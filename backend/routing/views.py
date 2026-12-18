
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework import status

from trips.serializers import TripInputSerializer

from routing.services.google_routes import (
    get_google_routes,
    GoogleRoutesError,
)

from routing.services.checkpoints import (
    generate_route_checkpoints,
)

from routing.services.weather_enrichment import (
    enrich_routes_with_weather,
)

from routing.services.route_recommendation import (
    recommend_best_route,
)


class GenerateRoutesView(APIView):
    """
    Generate alternative routes, checkpoints, weather forecasts,
    weather risk assessments and the best route recommendation.
    """

    def post(self, request):
        serializer = TripInputSerializer(data=request.data)

        if not serializer.is_valid():
            return Response(
                {
                    "success": False,
                    "message": "Invalid trip details.",
                    "errors": serializer.errors,
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        trip = serializer.validated_data

        try:
            # 1. Generate alternative routes using Google Routes API.
            routes = get_google_routes(
                origin=trip["origin"],
                destination=trip["destination"],
                departure_datetime=trip["departure_datetime"],
            )

            if not routes:
                return Response(
                    {
                        "success": False,
                        "message": "No routes were returned by the routing service.",
                    },
                    status=status.HTTP_502_BAD_GATEWAY,
                )

            interval = trip["checkpoint_interval_miles"]

            # 2. Generate geographic checkpoints for every route.
            for route in routes:
                route["checkpoints"] = generate_route_checkpoints(
                    route=route,
                    departure_datetime=trip["departure_datetime"],
                    interval_miles=interval,
                )

            # 3. Fetch weather and calculate risk at each checkpoint.
            routes = enrich_routes_with_weather(
                routes=routes,
                load_weight_lbs=float(trip["load_weight_lbs"]),
            )

            # 4. Evaluate and rank routes using the recommendation engine.
            routes = recommend_best_route(routes)

            # 5. Identify the recommended route.
            recommended_route = next(
                (
                    route
                    for route in routes
                    if route.get("is_recommended") is True
                ),
                None,
            )

            return Response(
                {
                    "success": True,
                    "message": (
                        "Routes, weather checkpoints, risk assessments "
                        "and route recommendations generated successfully."
                    ),
                    "trip": {
                        "origin": trip["origin"],
                        "destination": trip["destination"],
                        "departure_datetime": (
                            trip["departure_datetime"].isoformat()
                        ),
                        "load_weight_lbs": str(
                            trip["load_weight_lbs"]
                        ),
                        "checkpoint_interval_miles": interval,
                    },
                    "route_count": len(routes),
                    "recommended_route_id": (
                        recommended_route["route_id"]
                        if recommended_route
                        else None
                    ),
                    "routes": routes,
                },
                status=status.HTTP_200_OK,
            )

        except (GoogleRoutesError, ValueError) as error:
            return Response(
                {
                    "success": False,
                    "message": str(error),
                },
                status=status.HTTP_502_BAD_GATEWAY,
            )
