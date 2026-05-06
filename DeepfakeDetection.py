import os, cv2, torch, numpy as np
import torch.nn as nn
import torch.nn.functional as F
import torchvision.models as models
from torchvision import transforms, datasets
from torch.utils.data import DataLoader, random_split
from facenet_pytorch import MTCNN
from PIL import Image
from tqdm import tqdm
from sklearn.metrics import accuracy_score, classification_report
from sklearn.metrics import accuracy_score, precision_recall_fscore_support

device = "cuda" if torch.cuda.is_available() else "cpu"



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
        """
        x ممكن يكون:
        - (B, C, H, W)  صورة واحدة لكل عينة
        - (B, T, C, H, W)  تسلسل فريمات لكل عينة
        """
        if x.dim() == 4:
         
            B, C, H, W = x.shape
            x = x.unsqueeze(1)

        B, T, C, H, W = x.shape

       
        x = x.reshape(B * T, C, H, W)          
        feats = self.cnn(x)                  
        feats = feats.view(B, T, self.feat_dim)  

        # LSTM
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
    return model.to(device)


def sample_frame_indices(total_frames, num_samples=8):
    if total_frames <= num_samples:
        return list(range(0, total_frames))
    step = total_frames / float(num_samples)
    return [int(i * step) for i in range(num_samples)]



if __name__ == "__main__":

    BASE_OUT = "./dataset"
    train_dir = os.path.join(BASE_OUT, "train")

    
    train_tfms = transforms.Compose([
        transforms.RandomResizedCrop(160, scale=(0.9, 1.0)),
        transforms.RandomHorizontalFlip(),
        transforms.ToTensor(),
        transforms.Normalize(mean=[0.485,0.456,0.406], std=[0.229,0.224,0.225]),
    ])

    full_dataset = datasets.ImageFolder(train_dir, transform=train_tfms)
    train_size = int(0.8 * len(full_dataset))
    val_size = len(full_dataset) - train_size
    train_ds, val_ds = random_split(full_dataset, [train_size, val_size])

    print(f" Dataset loaded: {len(full_dataset)} total images | {train_size} train | {val_size} val")
    print("Classes:", full_dataset.classes)

    train_loader = DataLoader(train_ds, batch_size=16, shuffle=True, num_workers=4, pin_memory=True)
    val_loader   = DataLoader(val_ds, batch_size=16, shuffle=False, num_workers=4, pin_memory=True)

    model = create_model(num_classes=2, pretrained=True)
    criterion = nn.CrossEntropyLoss()
    optimizer = torch.optim.AdamW(model.parameters(), lr=3e-4, weight_decay=1e-4)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=10)

    
def run_epoch(loader, train=True):
    if train:
        model.train()
    else:
        model.eval()

    all_preds, all_targets = [], []
    running_loss = 0.0

    for imgs, targets in loader:
        imgs, targets = imgs.to(device), targets.to(device)

        with torch.set_grad_enabled(train):
            logits = model(imgs)
            loss = criterion(logits, targets)

        if train:
            optimizer.zero_grad()
            loss.backward()
            optimizer.step()

        running_loss += loss.item() * imgs.size(0)

        preds = logits.argmax(dim=1).detach().cpu().numpy()
        all_preds.extend(preds.tolist())
        all_targets.extend(targets.detach().cpu().numpy().tolist())

    epoch_loss = running_loss / len(loader.dataset)
    acc = accuracy_score(all_targets, all_preds)

    return epoch_loss, acc, all_targets, all_preds

best_f1 = 0.0
EPOCHS = 4

for epoch in range(1, EPOCHS + 1):
    tr_loss, tr_acc, tr_true, tr_pred = run_epoch(train_loader, train=True)
    val_loss, val_acc, val_true, val_pred = run_epoch(val_loader, train=False)
    scheduler.step()

print(f"\nEpoch {epoch:02d}")
print(f"Train Loss: {tr_loss:.4f} | Train Accuracy: {tr_acc * 100:.2f}%")
print(f"Val Loss: {val_loss:.4f} | Val Accuracy: {val_acc * 100:.2f}%")

print("\nValidation Classification Report:")
print(classification_report(val_true, val_pred, target_names=full_dataset.classes))

    
if val_acc > best_f1:
    best_f1 = val_acc
    torch.save(model.state_dict(), "/teamspace/studios/this_studio/best_model.pth")
    print("Saved new best model")
