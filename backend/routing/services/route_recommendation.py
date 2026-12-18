
RISK_SEVERITY = {
    "LOW": 1,
    "MODERATE": 2,
    "HIGH": 3,
    "SEVERE": 4,
    "NO_TRAVEL": 5,
}


def calculate_route_metrics(route):
    """
    Calculate risk metrics using checkpoint-based road segments.

    Each checkpoint represents the segment ending at that checkpoint.
    NO_TRAVEL miles are included in severe_miles because they are
    more dangerous than ordinary severe-risk miles.
    """

    checkpoints = route.get("checkpoints", [])

    severe_miles = 0.0
    no_travel_miles = 0.0
    high_miles = 0.0

    total_weighted_risk = 0.0
    total_known_miles = 0.0
    unknown_miles = 0.0

    previous_distance = 0.0

    for checkpoint in checkpoints:
        current_distance = float(
            checkpoint.get("distance_miles", previous_distance)
        )

        segment_miles = max(
            0.0,
            current_distance - previous_distance
        )

        previous_distance = current_distance

        risk = checkpoint.get("risk") or {}
        overall_risk = risk.get("overall_risk", "UNKNOWN")

        severity = RISK_SEVERITY.get(overall_risk)

        if severity is None:
            unknown_miles += segment_miles
            continue

        total_weighted_risk += severity * segment_miles
        total_known_miles += segment_miles

        if overall_risk == "NO_TRAVEL":
            no_travel_miles += segment_miles
            severe_miles += segment_miles

        elif overall_risk == "SEVERE":
            severe_miles += segment_miles

        elif overall_risk == "HIGH":
            high_miles += segment_miles

    average_risk = (
        total_weighted_risk / total_known_miles
        if total_known_miles > 0
        else None
    )

    return {
        "severe_miles": round(severe_miles, 2),
        "no_travel_miles": round(no_travel_miles, 2),
        "high_miles": round(high_miles, 2),
        "average_risk": (
            round(average_risk, 3)
            if average_risk is not None
            else None
        ),
        "unknown_miles": round(unknown_miles, 2),
        "assessed_miles": round(total_known_miles, 2),
    }


def recommend_best_route(routes):
    """
    Rank routes using the assessment priority:

    1. Fewest Severe-or-worse miles.
    2. Fewest High miles.
    3. Lowest average risk.
    4. Shortest travel time.

    Safety handling:
    - Fully assessed routes rank ahead of partially assessed routes.
    - A route is recommended only if at least one route is fully assessed.
    - If every route has unknown weather data, no route is recommended.
    """

    if not routes:
        return []

    evaluated_routes = []

    for route in routes:
        metrics = calculate_route_metrics(route)

        duration_seconds = int(
            route["duration"].rstrip("s")
        )

        route["risk_summary"] = metrics

        fully_assessed = metrics["unknown_miles"] == 0

        route["_recommendation_sort"] = (
            0 if fully_assessed else 1,
            metrics["severe_miles"],
            metrics["high_miles"],
            (
                metrics["average_risk"]
                if metrics["average_risk"] is not None
                else float("inf")
            ),
            duration_seconds,
        )

        evaluated_routes.append(route)

    evaluated_routes.sort(
        key=lambda route: route["_recommendation_sort"]
    )

    # Recommend only when at least one route has complete weather data.
    has_fully_assessed_route = any(
        route["risk_summary"]["unknown_miles"] == 0
        for route in evaluated_routes
    )

    for rank, route in enumerate(evaluated_routes, start=1):
        route["recommendation_rank"] = rank

        route["is_recommended"] = (
            rank == 1 and has_fully_assessed_route
        )

        route.pop("_recommendation_sort", None)

    return evaluated_routes
