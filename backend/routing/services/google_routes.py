
import requests

from django.conf import settings


GOOGLE_ROUTES_URL = (
    "https://routes.googleapis.com/directions/v2:computeRoutes"
)


class GoogleRoutesError(Exception):
    """Raised when Google Routes API fails."""


def get_google_routes(origin, destination, departure_datetime):
    api_key = settings.GOOGLE_MAPS_API_KEY

    if not api_key:
        raise GoogleRoutesError(
            "Google Maps API key is not configured."
        )

    headers = {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": api_key,
        "X-Goog-FieldMask": (
            "routes.duration,"
            "routes.distanceMeters,"
            "routes.polyline.encodedPolyline"
        ),
    }

    payload = {
        "origin": {
            "address": origin
        },
        "destination": {
            "address": destination
        },
        "travelMode": "DRIVE",
        "routingPreference": "TRAFFIC_AWARE",
        "computeAlternativeRoutes": True,
        "departureTime": departure_datetime.isoformat(),
        "regionCode": "IN",
        "languageCode": "en",
        "units": "METRIC",
    }

    try:
        response = requests.post(
            GOOGLE_ROUTES_URL,
            headers=headers,
            json=payload,
            timeout=30,
        )

        if not response.ok:
            try:
                error_data = response.json()
            except ValueError:
                error_data = response.text

            raise GoogleRoutesError(
                f"Google API returned HTTP {response.status_code}: "
                f"{error_data}"
            )

        data = response.json()

    except requests.RequestException as error:
        raise GoogleRoutesError(
            f"Google Routes API connection failed: {error}"
        ) from error

    routes = data.get("routes", [])

    if not routes:
        raise GoogleRoutesError(
            "Google did not return any routes."
        )

    processed_routes = []

    for index, route in enumerate(routes, start=1):
        distance_meters = route.get("distanceMeters")
        duration = route.get("duration")
        encoded_polyline = (
            route.get("polyline", {}).get("encodedPolyline")
        )

        if (
            distance_meters is None
            or not duration
            or not encoded_polyline
        ):
            continue

        processed_routes.append({
            "route_id": index,
            "distance_meters": distance_meters,
            "distance_km": round(distance_meters / 1000, 2),
            "duration": duration,
            "encoded_polyline": encoded_polyline,
        })

    if not processed_routes:
        raise GoogleRoutesError(
            "Google returned routes with incomplete data."
        )

    return processed_routes
