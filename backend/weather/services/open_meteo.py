
import requests

from datetime import datetime, timedelta, timezone


OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast"


class OpenMeteoError(Exception):
    """Raised when Open-Meteo forecast requests fail."""


def parse_forecast_datetime(value):
    """Convert an ISO timestamp into a timezone-aware datetime."""

    parsed = datetime.fromisoformat(
        value.replace("Z", "+00:00")
    )

    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)

    return parsed.astimezone(timezone.utc)


def get_forecasts_for_locations(locations):
    """
    Fetch hourly forecasts for multiple coordinates in one request.

    Returns:
        {
            (latitude, longitude): forecast_data
        }
    """

    if not locations:
        return {}

    coordinates = list(locations.keys())

    latitudes = ",".join(str(item[0]) for item in coordinates)
    longitudes = ",".join(str(item[1]) for item in coordinates)

    params = {
        "latitude": latitudes,
        "longitude": longitudes,
        "hourly": (
            "wind_speed_10m,"
            "wind_gusts_10m,"
            "rain,"
            "snowfall,"
            "precipitation_probability"
        ),
        "wind_speed_unit": "mph",
        "precipitation_unit": "inch",
        "timezone": "UTC",
        "forecast_days": 7,
    }

    try:
        response = requests.get(
            OPEN_METEO_URL,
            params=params,
            timeout=30,
        )

        response.raise_for_status()
        data = response.json()

    except requests.RequestException as error:
        raise OpenMeteoError(
            f"Open-Meteo request failed: {error}"
        ) from error

    except ValueError as error:
        raise OpenMeteoError(
            f"Invalid Open-Meteo response: {error}"
        ) from error

    if len(coordinates) == 1:
        results = [data]
    else:
        results = data

    if not isinstance(results, list):
        raise OpenMeteoError(
            "Unexpected Open-Meteo response format."
        )

    if len(results) != len(coordinates):
        raise OpenMeteoError(
            "Forecast count does not match requested locations."
        )

    forecast_map = {}

    for coordinate, forecast in zip(coordinates, results):

        hourly = forecast.get("hourly", {})

        if not hourly.get("time"):
            raise OpenMeteoError(
                f"No hourly forecast for coordinate {coordinate}."
            )

        forecast_map[coordinate] = forecast

    return forecast_map


def get_weather_at_arrival(forecast, estimated_arrival):
    """Select the hourly forecast closest to checkpoint arrival."""

    if isinstance(estimated_arrival, str):
        estimated_arrival = parse_forecast_datetime(
            estimated_arrival
        )

    if estimated_arrival.tzinfo is None:
        raise ValueError(
            "Checkpoint arrival must include a timezone."
        )

    arrival = estimated_arrival.astimezone(timezone.utc)

    hourly = forecast["hourly"]
    times = hourly["time"]

    forecast_times = [
        parse_forecast_datetime(timestamp)
        for timestamp in times
    ]

    nearest_index = min(
        range(len(forecast_times)),
        key=lambda index: abs(
            (forecast_times[index] - arrival).total_seconds()
        ),
    )

    forecast_time = forecast_times[nearest_index]

    difference = abs(
        (forecast_time - arrival).total_seconds()
    )

    if difference > 30 * 60:
        raise ValueError(
            "No hourly forecast available within 30 minutes "
            "of checkpoint arrival."
        )

    def get_value(variable):
        values = hourly.get(variable)

        if values is None:
            return None

        return values[nearest_index]

    return {
        "forecast_time": forecast_time.isoformat(),
        "wind_speed": get_value("wind_speed_10m"),
        "wind_gust": get_value("wind_gusts_10m"),
        "wind_unit": "MILES_PER_HOUR",
        "rain_inches_per_hour": get_value("rain"),
        "rain_unit": "INCHES",
        "snowfall_cm": get_value("snowfall"),
        "precipitation_probability": get_value(
            "precipitation_probability"
        ),
    }


def get_weather_forecast_series(
    forecast,
    start_time,
    hours=48,
):
    """
    Return hourly weather observations for a forecast window.

    The result contains one item for each available forecast hour.
    """

    if isinstance(start_time, str):
        start_time = parse_forecast_datetime(start_time)

    if start_time.tzinfo is None:
        raise ValueError(
            "Forecast start time must include a timezone."
        )

    start_time = start_time.astimezone(timezone.utc)
    end_time = start_time + timedelta(hours=hours)

    hourly = forecast["hourly"]
    times = hourly.get("time", [])

    series = []

    for index, timestamp in enumerate(times):

        forecast_time = parse_forecast_datetime(timestamp)

        if forecast_time < start_time or forecast_time > end_time:
            continue

        def get_value(variable):
            values = hourly.get(variable)

            if values is None or index >= len(values):
                return None

            return values[index]

        series.append({
            "forecast_time": forecast_time.isoformat(),
            "wind_speed": get_value("wind_speed_10m"),
            "wind_gust": get_value("wind_gusts_10m"),
            "wind_unit": "MILES_PER_HOUR",
            "rain_inches_per_hour": get_value("rain"),
            "rain_unit": "INCHES",
            "snowfall_cm": get_value("snowfall"),
            "precipitation_probability": get_value(
                "precipitation_probability"
            ),
        })

    return series
