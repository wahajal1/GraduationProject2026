from httpx import request
from supabase import create_client

url = "https://jakcpwyzesakcubkidut.supabase.co"
key = "sb_publishable_oxJ8eluoUYYvnmZSTzZNBA_9NTMnlmm"

supabase = create_client(url, key)
print(url)
print(key)
import requests
req = requests.get("https://jakcpwyzesakcubkidut.supabase.co")
if req == None:
    print("nothing")
else: 
 print("Something", req)