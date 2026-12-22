from django.conf import settings
from django.contrib import admin
from django.urls import include, path, re_path
from django.views.static import serve

urlpatterns = [
    path("django-admin/", admin.site.urls),
    path("api/", include("accounts.urls")),
    path("api/", include("inventory.urls")),
    path("api/", include("branches.urls")),
    path("api/", include("payroll.urls")),
    # Uploaded media (item images, profile photos) is served by the app
    # itself — the docroot .htaccess already forwards /media/ to Passenger
    # and there is no separate static-media host on cPanel. This also
    # covers dev (replaces django.conf.urls.static's DEBUG-only mount).
    re_path(
        r"^media/(?P<path>.*)$",
        serve,
        {"document_root": settings.MEDIA_ROOT},
    ),
]
