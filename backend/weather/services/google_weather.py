
import time
import requests

from datetime import datetime, timezone
from django.conf import settings


GOOGLE_WEATHER_URL = (
    "https://weather.googleapis.com/v1/forecast/hours:lookup"
)

MAX_RETRIES = 3
INITIAL_RETRY_DELAY = 2
MAX_RETRY_DELAY = 30


class WeatherAPIError(Exception):
    """Raised when Google Weather API requests fail."""


def make_weather_request(params):
    """
    Make a Google Weather API request with retries for
    temporary rate-limit and server errors.
    """

    for attempt in range(MAX_RETRIES + 1):
        try:
            response = requests.get(
                GOOGLE_WEATHER_URL,
                params=params,
                timeout=20,
            )

            # Retry rate limits and temporary server errors.
            if response.status_code == 429 or response.status_code >= 500:
                if attempt == MAX_RETRIES:
                    response.raise_for_status()

                retry_after = response.headers.get("Retry-After")

                try:
                    delay = float(retry_after)
                except (TypeError, ValueError):
                    delay = INITIAL_RETRY_DELAY * (2 ** attempt)

                time.sleep(min(delay, MAX_RETRY_DELAY))
                continue

            response.raise_for_status()
            return response.json()

        except requests.Timeout as error:
            if attempt == MAX_RETRIES:
                raise WeatherAPIError(
                    f"Google Weather API timed out: {error}"
                ) from error

            time.sleep(
                min(
                    INITIAL_RETRY_DELAY * (2 ** attempt),
                    MAX_RETRY_DELAY,
                )
            )

        except requests.HTTPError as error:
            raise WeatherAPIError(
                f"Google Weather API returned an HTTP error: {error}"
            ) from error

        except requests.RequestException as error:
            raise WeatherAPIError(
                f"Google Weather API request failed: {error}"
            ) from error

    raise WeatherAPIError(
        "Google Weather API request failed after retries."
    )


def get_weather_forecast(latitude, longitude, hours=48):
    """Fetch hourly forecasts for a checkpoint."""

    api_key = settings.GOOGLE_WEATHER_API_KEY

    if not api_key:
        raise WeatherAPIError(
            "Google Weather API key is not configured."
        )

    params = {
        "key": api_key,
        "location.latitude": latitude,
        "location.longitude": longitude,
        "hours": hours,
        "pageSize": 24,
        "unitsSystem": "IMPERIAL",
    }

    forecasts = []

    try:
        while True:
            data = make_weather_request(params)

            forecasts.extend(
                data.get("forecastHours", [])
            )

            next_token = data.get("nextPageToken")

            if not next_token:
                break

            params["pageToken"] = next_token

    except WeatherAPIError:
        raise

    if not forecasts:
        raise WeatherAPIError(
            "Google returned no hourly forecast data."
        )

    return forecasts


def get_weather_at_arrival(forecasts, estimated_arrival):
    """Select the forecast closest to the checkpoint ETA."""

    if not forecasts:
        raise ValueError(
            "No forecast records were provided."
        )

    if isinstance(estimated_arrival, str):
        estimated_arrival = datetime.fromisoformat(
            estimated_arrival.replace("Z", "+00:00")
        )

    if estimated_arrival.tzinfo is None:
        raise ValueError(
            "Arrival time must include a timezone."
        )

    arrival_utc = estimated_arrival.astimezone(timezone.utc)

    def get_forecast_time(forecast):
        return datetime.fromisoformat(
            forecast["interval"]["startTime"].replace(
                "Z", "+00:00"
            )
        ).astimezone(timezone.utc)

    nearest = min(
        forecasts,
        key=lambda forecast: abs(
            (
                get_forecast_time(forecast) - arrival_utc
            ).total_seconds()
        ),
    )

    wind = nearest.get("wind", {})
    precipitation = nearest.get("precipitation", {})

    wind_speed = wind.get("speed", {})
    wind_gust = wind.get("gust", {})
    rain_amount = precipitation.get("qpf", {})
    snow_amount = precipitation.get("snowQpf", {})
    probability = precipitation.get("probability", {})

    return {
        "forecast_time": get_forecast_time(nearest).isoformat(),
        "wind_speed": wind_speed.get("value"),
        "wind_unit": wind_speed.get("unit"),
        "wind_gust": wind_gust.get("value"),
        "precipitation_amount": rain_amount.get("quantity"),
        "precipitation_unit": rain_amount.get("unit"),
        "precipitation_type": probability.get("type"),
        "precipitation_probability": probability.get("percent"),
        "snow_amount": snow_amount.get("quantity"),
        "snow_unit": snow_amount.get("unit"),
    }
