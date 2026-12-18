
from django.urls import path

from routing.views import GenerateRoutesView


urlpatterns = [
    path(
        "generate/",
        GenerateRoutesView.as_view(),
        name="generate-routes",
    ),
]
