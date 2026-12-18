
from decimal import Decimal

from rest_framework import serializers


class TripInputSerializer(serializers.Serializer):
    origin = serializers.CharField(
        max_length=255,
        trim_whitespace=True,
    )

    destination = serializers.CharField(
        max_length=255,
        trim_whitespace=True,
    )

    departure_datetime = serializers.DateTimeField()

    load_weight_lbs = serializers.DecimalField(
        max_digits=10,
        decimal_places=2,
        min_value=Decimal("0.01"),
    )

    checkpoint_interval_miles = serializers.ChoiceField(
        choices=[10, 25, 50],
        default=25,
        required=False,
    )

    def validate(self, attrs):
        origin = attrs["origin"].strip()
        destination = attrs["destination"].strip()

        if not origin:
            raise serializers.ValidationError({
                "origin": "Origin cannot be empty."
            })

        if not destination:
            raise serializers.ValidationError({
                "destination": "Destination cannot be empty."
            })

        if origin.casefold() == destination.casefold():
            raise serializers.ValidationError({
                "destination": (
                    "Origin and destination must be different."
                )
            })

        attrs["origin"] = origin
        attrs["destination"] = destination

        return attrs
