
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework import status

from .serializers import TripInputSerializer


class TripValidationView(APIView):
    """
    Validate trip details submitted to RouteWise.
    """

    def post(self, request):
        serializer = TripInputSerializer(data=request.data)

        if serializer.is_valid():
            trip_data = serializer.validated_data

            return Response(
                {
                    "success": True,
                    "message": "Trip details validated successfully.",
                    "trip": {
                        "origin": trip_data["origin"],
                        "destination": trip_data["destination"],
                        "departure_datetime": trip_data[
                            "departure_datetime"
                        ].isoformat(),
                        "load_weight_lbs": str(
                            trip_data["load_weight_lbs"]
                        ),
                    },
                    "next_step": "Ready for route generation."
                },
                status=status.HTTP_200_OK
            )

        return Response(
            {
                "success": False,
                "message": "Invalid trip details.",
                "errors": serializer.errors
            },
            status=status.HTTP_400_BAD_REQUEST
        )
