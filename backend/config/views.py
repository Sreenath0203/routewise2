
from django.http import JsonResponse
from django.utils import timezone


def health_check(request):
    """
    Check whether the RouteWise backend is running.
    """
    return JsonResponse({
        "success": True,
        "application": "RouteWise",
        "message": "RouteWise backend is running successfully.",
        "status": "healthy",
        "timestamp": timezone.now().isoformat(),
    })
