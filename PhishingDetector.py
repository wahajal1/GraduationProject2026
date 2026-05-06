import joblib
import numpy as np
import re
from urllib.parse import urlparse
from scipy.sparse import hstack

# --- 1. Load the Saved Model ---
print("Loading model...")
try:
    # Load the "brain" (Model) and the "translator" (Vectorizer)
    loaded_model = joblib.load('phishing_model.pkl')
    loaded_vectorizer = joblib.load('vectorizer.pkl')
    print("Model loaded successfully!")
except FileNotFoundError:
    print("Error: .pkl files not found. Run the training script first.")
    exit()

# --- 2. Feature Extraction Function ---
# (Must be exactly the same as the training script)
def extract_features(url):
    features = []
    url = str(url)
    if not url.startswith(('http://', 'https://')):
        url = 'http://' + url

    try:
        parsed = urlparse(url)
        domain = parsed.netloc
        path = parsed.path
        query = parsed.query
    except:
        domain, path, query = "", "", ""

    suspicious_words = ['login', 'verify', 'update', 'account', 'secure', 'confirm']
    shorteners = ['bit.ly', 'tinyurl', 'goo.gl', 't.co']

    # Basic length & count
    features.append(len(url))
    features.append(len(domain))
    features.append(domain.count('.'))
    features.append(url.count('.'))
    features.append(url.count('-'))
    features.append(url.count('/'))
    features.append(url.count('?'))
    features.append(url.count('='))
    features.append(url.count('_'))
    
    # Boolean checks
    features.append(1 if '@' in url else 0)
    features.append(1 if url.rfind('//') > 7 else 0)
    features.append(1 if url.startswith('https') else 0)
    features.append(1 if 'www' in domain else 0)
    
    # Digits & special chars
    digits_count = sum(c.isdigit() for c in url)
    special_chars = sum(not c.isalnum() for c in url)
    features.append(digits_count / len(url) if len(url)>0 else 0)
    features.append(special_chars / len(url) if len(url)>0 else 0)
    
    # Domain analysis
    features.append(1 if any(c.isdigit() for c in domain) else 0)
    features.append(1 if re.match(r"\d+\.\d+\.\d+\.\d+", domain) else 0)
    
    # Path & query
    features.append(len(path))
    features.append(len(path.split('/')))
    features.append(len(query))
    features.append(query.count('&'))
    
    # Suspicious patterns
    features.append(sum(word in url.lower() for word in suspicious_words))
    features.append(1 if any(s in domain for s in shorteners) else 0)
    features.append(1 if re.search(r'%[0-9a-fA-F]{2}', url) else 0)

    return features

# --- 3. The Prediction Function  ---
def check_link(url):
    # WHITELIST: Trusted domains to bypass the model
    # any domain that is 100% safe
    whitelist_domains = [
        'gov.sa',       
        'edu.sa',       
        'taqat.sa',     
        'masar.sa',     
        'linkedin.com', 
        'bayt.com',     
        'hrsd.gov.sa',  
        'absher.sa',    
        'google.com', 'microsoft.com'
    ]

    # Clean URL for domain checking
    url_check = str(url).lower()
    if not url_check.startswith(('http://', 'https://')):
        url_check = 'http://' + url_check

    try:
        parsed = urlparse(url_check)
        domain = parsed.netloc
        if domain.startswith('www.'):
            domain = domain[4:]
    except:
        domain = ""

    # STEP 1: Check Whitelist
    for safe_domain in whitelist_domains:
        if domain == safe_domain or domain.endswith('.' + safe_domain):
            return {
                "status": "Safe",
                "reason": "Whitelisted Domain",
                "confidence": 1.0
            }

    # STEP 2: Use AI Model
    # Extract features using the function
    features_manual = np.array(extract_features(url)).reshape(1, -1)
    
    # Transform text using the loaded vectorizer
    features_ngram = loaded_vectorizer.transform([url])
    
    # Combine features
    features_combined = hstack([features_manual, features_ngram])
    
    # Predict Probability
    probs = loaded_model.predict_proba(features_combined)[0]
    phishing_prob = probs[1] # Probability of being Phishing
    
    # STEP 3: Apply Threshold (75% confidence rule)
    if phishing_prob > 0.75:
        return {
            "status": "Phishing",
            "reason": "AI Detection",
            "confidence": round(phishing_prob, 4)
        }
    else:
        return {
            "status": "Safe",
            "reason": "AI Verification (Low Risk)",
            "confidence": round(phishing_prob, 4)
        }

# --- 4. Test Example ---
# if __name__ == "__main__":
#     test_url = input("Enter a URL to test: ")
#     result = check_link(test_url)
#     print("\n--- Result ---")
#     print(f"Status: {result['status']}")
#     print(f"Confidence: {result['confidence'] * 100:.2f}%")
from datasets import load_dataset
import pandas as pd
from sklearn.metrics import accuracy_score, classification_report


dataset = load_dataset("kmack/Phishing_urls")

df = pd.DataFrame(dataset["train"])

df = df.sample(1000)

y_true = df["label"]
y_pred = []
print(df.columns)
for text in df["text"]:
    result = check_link(text)

    if result["status"] == "Phishing":
        y_pred.append(1)
    else:
        y_pred.append(0)

#Evaluate 
accuracy = accuracy_score(y_true, y_pred)
print(f"\nAccuracy: {accuracy * 100:.2f}%\n")
print(classification_report(y_true, y_pred))