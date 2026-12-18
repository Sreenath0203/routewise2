
import re

from datetime import timedelta

from routing.services.geometry import (
    decode_polyline,
    calculate_geometry_distance,
    interpolate_coordinate,
)


METERS_PER_MILE = 1609.344


def parse_google_duration(duration):
    """
    Convert Google's duration string, such as '23804s',
    into seconds.
    """

    match = re.fullmatch(r"(\d+(?:\.\d+)?)s", duration or "")

    if not match:
        raise ValueError(
            f"Invalid Google route duration: {duration}"
        )

    return float(match.group(1))


def generate_route_checkpoints(
    route,
    departure_datetime,
    interval_miles=25,
):
    """
    Generate geographic checkpoints along a Google route.

    Checkpoint distances use Google's road-route distance.
    Geographic positions are interpolated along the decoded
    route geometry.
    """

    if interval_miles not in (10, 25, 50):
        raise ValueError(
            "Checkpoint interval must be 10, 25, or 50 miles."
        )

    route_distance_meters = route.get("distance_meters")
    duration_seconds = parse_google_duration(
        route.get("duration")
    )

    if not route_distance_meters or route_distance_meters <= 0:
        raise ValueError("Route distance must be positive.")

    coordinates = decode_polyline(
        route.get("encoded_polyline")
    )

    cumulative_distances = calculate_geometry_distance(
        coordinates
    )

    geometry_distance = cumulative_distances[-1]

    if geometry_distance <= 0:
        raise ValueError("Route geometry has no measurable length.")

    route_distance_miles = (
        route_distance_meters / METERS_PER_MILE
    )

    interval_meters = interval_miles * METERS_PER_MILE

    checkpoints = []
    checkpoint_number = 1
    target_distance_meters = interval_meters

    while target_distance_meters < route_distance_meters:
        geometry_target = (
            target_distance_meters
            / route_distance_meters
            * geometry_distance
        )

        latitude, longitude = interpolate_coordinate(
            coordinates,
            cumulative_distances,
            geometry_target,
        )

        distance_fraction = (
            target_distance_meters / route_distance_meters
        )

        estimated_arrival = departure_datetime + timedelta(
            seconds=duration_seconds * distance_fraction
        )

        checkpoints.append({
            "checkpoint_number": checkpoint_number,
            "distance_miles": round(
                target_distance_meters / METERS_PER_MILE,
                2,
            ),
            "latitude": round(latitude, 6),
            "longitude": round(longitude, 6),
            "estimated_arrival": estimated_arrival.isoformat(),
            "is_destination": False,
        })

        checkpoint_number += 1
        target_distance_meters += interval_meters

    # Include the destination as the final weather checkpoint.
    destination_latitude, destination_longitude = coordinates[-1]

    destination_arrival = departure_datetime + timedelta(
        seconds=duration_seconds
    )

    checkpoints.append({
        "checkpoint_number": checkpoint_number,
        "distance_miles": round(route_distance_miles, 2),
        "latitude": round(destination_latitude, 6),
        "longitude": round(destination_longitude, 6),
        "estimated_arrival": destination_arrival.isoformat(),
        "is_destination": True,
    })

    return checkpoints
