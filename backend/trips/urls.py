
from django.urls import path

from .views import TripValidationView


urlpatterns = [
    path(
        'validate/',
        TripValidationView.as_view(),
        name='validate-trip'
    ),
]
