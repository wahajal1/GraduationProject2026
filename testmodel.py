# df.py
import os, cv2, torch, numpy as np
import torch.nn as nn
import torch.nn.functional as F
import torchvision.models as models
from torchvision import transforms
from PIL import Image


DEVICE = torch.device("cuda" if torch.cuda.is_available() else "cpu")
MODEL_PATH = "/teamspace/studios/this_studio/best_model.pth"
N_FRAMES   = 32

FAKE_CLASS_INDEX = 1  




class ResNeXtLSTM(nn.Module):
    def __init__(
        self,
        num_classes=2,
        hidden_size=256,
        num_layers=1,
        bidirectional=True,
        pretrained=True,
    ):
        super().__init__()

        backbone = models.resnext50_32x4d(
            weights=models.ResNeXt50_32X4D_Weights.DEFAULT if pretrained else None
        )

        self.cnn = nn.Sequential(*list(backbone.children())[:-1]) 
        self.feat_dim = backbone.fc.in_features  
        self.hidden_size = hidden_size
        self.num_layers = num_layers
        self.bidirectional = bidirectional

        self.lstm = nn.LSTM(
            input_size=self.feat_dim,
            hidden_size=hidden_size,
            num_layers=num_layers,
            batch_first=True,
            bidirectional=bidirectional,
        )

        dir_factor = 2 if bidirectional else 1
        self.fc = nn.Linear(hidden_size * dir_factor, num_classes)

    def forward(self, x):
       
        if x.dim() == 4:
            B, C, H, W = x.shape
            x = x.unsqueeze(1)  

        B, T, C, H, W = x.shape

        x = x.reshape(B * T, C, H, W)
        feats = self.cnn(x)                       
        feats = feats.view(B, T, self.feat_dim)  

        lstm_out, (h_n, c_n) = self.lstm(feats)

        if self.bidirectional:
            last_fwd = h_n[-2, :, :]
            last_bwd = h_n[-1, :, :]
            last = torch.cat([last_fwd, last_bwd], dim=1)
        else:
            last = h_n[-1, :, :]

        logits = self.fc(last)                    
        return logits




def create_model(num_classes=2, pretrained=True):
    model = ResNeXtLSTM(num_classes=num_classes, pretrained=pretrained)
    return model.to(DEVICE)


def sample_frame_indices(total_frames, num_samples=8):
    if total_frames <= 0:
        return []
    if total_frames <= num_samples:
        return list(range(total_frames))
    step = total_frames / float(num_samples)
    return [int(i * step) for i in range(num_samples)]



print(f"[INFO] Device: {DEVICE}")
print(f"[INFO] Model path exists? {os.path.exists(MODEL_PATH)} -> {MODEL_PATH}")
if not os.path.exists(MODEL_PATH):
    raise FileNotFoundError(f"Model weights not found: {MODEL_PATH}")

model = create_model(num_classes=2, pretrained=False)  
state = torch.load(MODEL_PATH, map_location=DEVICE)
model.load_state_dict(state)
model.eval()


inference_tfms = transforms.Compose([
    transforms.Resize(180),
    transforms.CenterCrop(160),
    transforms.ToTensor(),
    transforms.Normalize(
        mean=[0.485, 0.456, 0.406],
        std=[0.229, 0.224, 0.225],
    ),
])


def preprocess_frame(rgb_img):
    """
    rgb_img:
        - numpy array (H, W, 3)
        - أو PIL.Image
    return:
        Tensor شكلها (1,3,160,160)
    """

    if isinstance(rgb_img, Image.Image):
        pil_img = rgb_img.convert("RGB")
    else:
        pil_img = Image.fromarray(rgb_img).convert("RGB")

    t = inference_tfms(pil_img)         
    assert isinstance(t, torch.Tensor), f"inference_tfms لم يرجع Tensor بل {type(t)}"
    return t.unsqueeze(0).to(DEVICE)    



@torch.inference_mode()
def predict_video(video_path: str, n_frames: int = N_FRAMES):
    if not os.path.exists(video_path):
        return {"prob_fake": None, "label": "unknown", "reason": "video_not_found"}

    cap = cv2.VideoCapture(video_path)
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))

    if total <= 0:
        cap.release()
        return {"prob_fake": None, "label": "unknown", "reason": "no_frames"}

    idxs = sample_frame_indices(total, num_samples=n_frames)
    if len(idxs) == 0:
        cap.release()
        return {"prob_fake": None, "label": "unknown", "reason": "empty_indices"}

    probs_fake = []

    for fidx in idxs:
        cap.set(cv2.CAP_PROP_POS_FRAMES, fidx)
        ok, frame = cap.read()
        if not ok or frame is None:
            continue

        
        rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)

        
        x = preprocess_frame(rgb)        

        logits = model(x)               
        probs = F.softmax(logits, dim=1)[0]
        prob_fake = probs[FAKE_CLASS_INDEX].item()
        probs_fake.append(prob_fake)

    cap.release()

    if len(probs_fake) == 0:
        return {"prob_fake": None, "label": "unknown", "reason": "no_valid_frames"}

    mean_prob = float(np.mean(probs_fake))

    
    THRESHOLD = 0.7   

    label = "FAKE" if mean_prob >= THRESHOLD else "REAL"

    return {
        "prob_fake": round(mean_prob, 3),
        "label": label,
        "frames_used": len(probs_fake),
        "total_frames": total,
        "fake_probs_per_frame": [round(p, 3) for p in probs_fake],
    }


if __name__ == "__main__":
    test_video = "Screen Recording 2025-10-24 172305.mp4"
    res = predict_video(test_video)
    print(res)
