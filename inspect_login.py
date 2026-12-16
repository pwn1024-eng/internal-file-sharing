import requests

url = "http://192.168.0.252/js/main.js"
text = requests.get(url).text
lines = text.splitlines()

keywords = [
    "gVar.passwd",
    "gVar.user",
    "UserLoginEvent",
    "loginState",
    "m_cyUserPwdValue",
    "IDS_PASSWORD_ERROR"
]

for keyword in keywords:
    print("\n" + "=" * 60)
    print("SEARCH:", keyword)
    print("=" * 60)

    matches = [
        i for i, line in enumerate(lines)
        if keyword.lower() in line.lower()
    ]

    for i in matches:
        start = max(0, i - 8)
        end = min(len(lines), i + 12)

        for j in range(start, end):
            print(f"{j+1}: {lines[j]}")
        print("-" * 40)
