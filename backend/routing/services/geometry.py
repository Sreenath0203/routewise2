
import math


EARTH_RADIUS_METERS = 6_371_008.8


def decode_polyline(encoded):
    """
    Decode a Google encoded polyline into (latitude, longitude) pairs.
    """

    if not encoded:
        raise ValueError("Encoded polyline is empty.")

    coordinates = []
    index = 0
    latitude = 0
    longitude = 0

    while index < len(encoded):
        values = []

        for _ in range(2):
            result = 0
            shift = 0

            while True:
                if index >= len(encoded):
                    raise ValueError("Invalid encoded polyline.")

                byte = ord(encoded[index]) - 63
                index += 1

                result |= (byte & 0x1F) << shift
                shift += 5

                if byte < 0x20:
                    break

                if shift > 30:
                    raise ValueError("Invalid encoded polyline value.")

            delta = (
                ~(result >> 1)
                if result & 1
                else result >> 1
            )

            values.append(delta)

        latitude += values[0]
        longitude += values[1]

        coordinates.append((
            latitude / 100000.0,
            longitude / 100000.0
        ))

    return coordinates


def haversine_distance(point_a, point_b):
    """
    Calculate the great-circle distance between two coordinates.
    Returns distance in meters.
    """

    lat1, lon1 = map(math.radians, point_a)
    lat2, lon2 = map(math.radians, point_b)

    delta_lat = lat2 - lat1
    delta_lon = lon2 - lon1

    value = (
        math.sin(delta_lat / 2) ** 2
        + math.cos(lat1)
        * math.cos(lat2)
        * math.sin(delta_lon / 2) ** 2
    )

    value = min(1.0, max(0.0, value))

    return (
        2
        * EARTH_RADIUS_METERS
        * math.asin(math.sqrt(value))
    )


def calculate_geometry_distance(coordinates):
    """
    Calculate the cumulative geographic distance along a polyline.
    """

    if len(coordinates) < 2:
        raise ValueError(
            "A route must contain at least two coordinates."
        )

    cumulative_distances = [0.0]

    for index in range(1, len(coordinates)):
        segment_distance = haversine_distance(
            coordinates[index - 1],
            coordinates[index]
        )

        cumulative_distances.append(
            cumulative_distances[-1] + segment_distance
        )

    return cumulative_distances


def interpolate_coordinate(
    coordinates,
    cumulative_distances,
    target_distance
):
    """
    Find the coordinate at a specified distance along the polyline.
    """

    if target_distance <= 0:
        return coordinates[0]

    if target_distance >= cumulative_distances[-1]:
        return coordinates[-1]

    for index in range(1, len(cumulative_distances)):
        segment_start = cumulative_distances[index - 1]
        segment_end = cumulative_distances[index]

        if segment_end >= target_distance:
            segment_length = segment_end - segment_start

            if segment_length == 0:
                return coordinates[index]

            fraction = (
                (target_distance - segment_start)
                / segment_length
            )

            start_lat, start_lon = coordinates[index - 1]
            end_lat, end_lon = coordinates[index]

            latitude = (
                start_lat
                + fraction * (end_lat - start_lat)
            )

            longitude = (
                start_lon
                + fraction * (end_lon - start_lon)
            )

            return latitude, longitude

    return coordinates[-1]
