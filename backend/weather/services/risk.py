
def classify_wind_risk(wind_mph, load_weight_lbs):
    if wind_mph is None:
        return "UNKNOWN"

    if wind_mph >= 55:
        return "NO_TRAVEL"

    if wind_mph >= 45:
        if load_weight_lbs > 30000:
            return "NO_TRAVEL"
        return "SEVERE"

    if wind_mph >= 35:
        if load_weight_lbs > 40000:
            return "SEVERE"
        return "HIGH"

    if wind_mph >= 25:
        return "MODERATE"

    return "LOW"


def classify_rain_risk(rain_inches_per_hour):
    if rain_inches_per_hour is None:
        return "UNKNOWN"

    if rain_inches_per_hour > 1.00:
        return "NO_TRAVEL"
    if rain_inches_per_hour >= 0.50:
        return "SEVERE"
    if rain_inches_per_hour >= 0.25:
        return "HIGH"
    if rain_inches_per_hour >= 0.10:
        return "MODERATE"

    return "LOW"


def classify_snow_risk(snow_inches_per_hour):
    if snow_inches_per_hour is None:
        return "UNKNOWN"

    if snow_inches_per_hour > 3.00:
        return "NO_TRAVEL"
    if snow_inches_per_hour >= 2.00:
        return "SEVERE"
    if snow_inches_per_hour >= 1.00:
        return "HIGH"
    if snow_inches_per_hour >= 0.50:
        return "MODERATE"

    return "LOW"


def calculate_weather_risk(
    wind_mph,
    rain_inches_per_hour,
    snow_inches_per_hour,
    load_weight_lbs,
):
    wind_risk = classify_wind_risk(
        wind_mph, load_weight_lbs
    )

    rain_risk = classify_rain_risk(
        rain_inches_per_hour
    )

    snow_risk = classify_snow_risk(
        snow_inches_per_hour
    )

    severity_order = {
        "LOW": 1,
        "MODERATE": 2,
        "HIGH": 3,
        "SEVERE": 4,
        "NO_TRAVEL": 5,
        "UNKNOWN": 0,
    }

    risks = {
        "wind": wind_risk,
        "rain": rain_risk,
        "snow": snow_risk,
    }

    overall_risk = max(
        risks.values(),
        key=lambda risk: severity_order[risk],
    )

    return {
        "wind_risk": wind_risk,
        "rain_risk": rain_risk,
        "snow_risk": snow_risk,
        "overall_risk": overall_risk,
    }
