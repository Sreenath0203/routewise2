
from datetime import datetime, timezone

from weather.services.open_meteo import (
    get_forecasts_for_locations,
    get_weather_at_arrival,
    get_weather_forecast_series,
    parse_forecast_datetime,
    OpenMeteoError,
)

from weather.services.risk import calculate_weather_risk


UNKNOWN_RISK = {
    "wind_risk": "UNKNOWN",
    "rain_risk": "UNKNOWN",
    "snow_risk": "UNKNOWN",
    "overall_risk": "UNKNOWN",
}


def calculate_weather_and_risk(weather, load_weight_lbs):
    """Calculate checkpoint weather risk from a weather observation."""

    snowfall_cm = weather.get("snowfall_cm")

    snow_inches = (
        snowfall_cm / 2.54
        if snowfall_cm is not None
        else None
    )

    risk = calculate_weather_risk(
        wind_mph=weather.get("wind_speed"),
        rain_inches_per_hour=weather.get(
            "rain_inches_per_hour"
        ),
        snow_inches_per_hour=snow_inches,
        load_weight_lbs=float(load_weight_lbs),
    )

    return {
        **weather,
        "snow_inches_per_hour": snow_inches,
    }, risk


def enrich_routes_with_weather(routes, load_weight_lbs):
    """
    Enrich route checkpoints with:
    1. Weather at estimated checkpoint arrival.
    2. Hourly weather and risk forecasts for the next 48 hours.

    The 48-hour window starts at the earliest checkpoint ETA.
    """

    forecast_cache = {}
    locations = {}

    # Collect unique checkpoint coordinates across all routes.
    for route in routes:
        for checkpoint in route["checkpoints"]:

            coordinate = (
                round(checkpoint["latitude"], 4),
                round(checkpoint["longitude"], 4),
            )

            locations[coordinate] = coordinate

    # Determine a common forecast window for all routes.
    arrival_times = []

    for route in routes:
        for checkpoint in route["checkpoints"]:
            try:
                arrival_times.append(
                    parse_forecast_datetime(
                        checkpoint["estimated_arrival"]
                    )
                )
            except (ValueError, TypeError, KeyError):
                continue

    forecast_start = (
        min(arrival_times)
        if arrival_times
        else datetime.now(timezone.utc)
    )

    # Fetch forecasts for all unique locations.
    try:
        forecast_cache = get_forecasts_for_locations(locations)

    except OpenMeteoError as error:

        for route in routes:
            for checkpoint in route["checkpoints"]:
                checkpoint["weather"] = None
                checkpoint["weather_forecast"] = []
                checkpoint["risk"] = UNKNOWN_RISK.copy()
                checkpoint["weather_status"] = "unavailable"
                checkpoint["weather_error"] = str(error)

        return routes

    # Enrich each checkpoint.
    for route in routes:
        for checkpoint in route["checkpoints"]:

            coordinate = (
                round(checkpoint["latitude"], 4),
                round(checkpoint["longitude"], 4),
            )

            try:
                forecast = forecast_cache[coordinate]

                # Existing arrival-time weather.
                arrival_weather = get_weather_at_arrival(
                    forecast,
                    checkpoint["estimated_arrival"],
                )

                arrival_weather, arrival_risk = (
                    calculate_weather_and_risk(
                        arrival_weather,
                        load_weight_lbs,
                    )
                )

                # Additional hourly forecast for the next 48 hours.
                hourly_series = get_weather_forecast_series(
                    forecast,
                    forecast_start,
                    hours=48,
                )

                weather_forecast = []

                for hourly_weather in hourly_series:

                    enriched_weather, hourly_risk = (
                        calculate_weather_and_risk(
                            hourly_weather,
                            load_weight_lbs,
                        )
                    )

                    weather_forecast.append({
                        **enriched_weather,
                        "risk": hourly_risk,
                    })

                checkpoint["weather"] = arrival_weather
                checkpoint["risk"] = arrival_risk
                checkpoint["weather_forecast"] = weather_forecast
                checkpoint["weather_status"] = "available"

            except (
                KeyError,
                ValueError,
                TypeError,
            ) as error:

                checkpoint["weather"] = None
                checkpoint["weather_forecast"] = []
                checkpoint["risk"] = UNKNOWN_RISK.copy()
                checkpoint["weather_status"] = "unavailable"
                checkpoint["weather_error"] = str(error)

    return routes
