
import os
import requests
import xml.etree.ElementTree as ET
from requests.auth import HTTPBasicAuth

IP = "192.168.0.252"
USER = "admin"
PASSWORD = os.environ.get("CAMERA_PASSWORD")

if not PASSWORD:
    raise RuntimeError("Set CAMERA_PASSWORD first")

session = requests.Session()

# Step 1: Custom camera login
login_url = f"http://{IP}/Security/UserAuth"

login = session.put(
    login_url,
    data={
        "Username": USER,
        "Password": PASSWORD
    },
    headers={
        "If-Modified-Since": "0",
        "Content-Type": "application/x-www-form-urlencoded"
    },
    timeout=15
)

print("\nLOGIN RESPONSE")
print("HTTP:", login.status_code)
print(login.text[:1000])

# Extract camera login status
try:
    root = ET.fromstring(login.content)
    status = root.findtext("statusCode")
    print("Camera statusCode:", status)
except ET.ParseError:
    status = None
    print("Could not parse login XML")

# Step 2: Test authenticated API
print("\nNETWORK PORT TEST")

url = f"http://{IP}/Network/Port"

response = session.get(
    url,
    auth=HTTPBasicAuth(USER, PASSWORD),
    headers={"If-Modified-Since": "0"},
    timeout=15
)

print("HTTP:", response.status_code)
print("Content-Type:", response.headers.get("Content-Type"))
print("WWW-Authenticate:", response.headers.get("WWW-Authenticate"))
print("Response:", response.text[:1500])

# Step 3: Test snapshot only if API authentication works
if response.status_code == 200:
    print("\nNETWORK API ACCESSIBLE")

    snapshot_url = f"http://{IP}/Snapshot/1/RemoteImageCapture"

    snap = session.get(
        snapshot_url,
        params={"ImageFormat": "2"},
        auth=HTTPBasicAuth(USER, PASSWORD),
        timeout=15
    )

    print("SNAPSHOT HTTP:", snap.status_code)
    print("SNAPSHOT TYPE:", snap.headers.get("Content-Type"))

    if snap.status_code == 200 and snap.content.startswith(b"\xff\xd8\xff"):
        with open("snapshot.jpg", "wb") as f:
            f.write(snap.content)

        print("SUCCESS: snapshot.jpg saved")
    else:
        print("Snapshot retrieval unsuccessful")
else:
    print("\nAuthentication or API access still needs investigation.")
