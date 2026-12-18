
import os
import requests
from dotenv import load_dotenv

load_dotenv()

API_KEY = os.getenv("GOOGLE_MAPS_API_KEY")

if not API_KEY:
    raise SystemExit("ERROR: Google API key not found in .env")

URL = "https://routes.googleapis.com/directions/v2:computeRoutes"

headers = {
    "Content-Type": "application/json",
    "X-Goog-Api-Key": API_KEY,
    "X-Goog-FieldMask": (
        "routes.duration,"
        "routes.distanceMeters,"
        "routes.polyline.encodedPolyline"
    ),
}

payload = {
    "origin": {
        "address": "Coimbatore, Tamil Nadu, India"
    },
    "destination": {
        "address": "Bengaluru, Karnataka, India"
    },
    "travelMode": "DRIVE",
    "computeAlternativeRoutes": True,
    "regionCode": "IN",
    "languageCode": "en",
    "units": "METRIC",
}

print("\nTesting Google Routes API...")
print("Route: Coimbatore -> Bengaluru\n")

try:
    response = requests.post(
        URL,
        headers=headers,
        json=payload,
        timeout=30,
    )

    print("HTTP Status:", response.status_code)

    if response.status_code != 200:
        print("\nAPI Error:")
        print(response.text)
        raise SystemExit(1)

    data = response.json()
    routes = data.get("routes", [])

    if not routes:
        print("No routes returned by Google.")
        raise SystemExit(1)

    print(f"\nSUCCESS: Google returned {len(routes)} route(s).\n")

    for index, route in enumerate(routes, start=1):
        distance_km = route.get("distanceMeters", 0) / 1000
        duration = route.get("duration", "Unknown")

        print(f"Route {index}")
        print(f"Distance: {distance_km:.2f} km")
        print(f"Duration: {duration}")
        print("-" * 35)

    print("\nGoogle Routes API test completed.")

except requests.RequestException as error:
    print("Connection error:", error)
    raise SystemExit(1)
