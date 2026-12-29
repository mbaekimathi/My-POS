// Google Maps loader + helpers — Places autocomplete for the delivery
// address picker and Directions for the rider's journey ETA. The key
// comes from POS settings (`maps.api_key`, merged defaults → branch) or
// the VITE_GOOGLE_MAPS_KEY build env; without one the feature degrades
// to free-text addresses with no coordinates.

let loader = null;

export function mapsKey(cfg) {
  return (
    import.meta.env.VITE_GOOGLE_MAPS_KEY ||
    cfg?.maps?.api_key ||
    ""
  ).trim();
}

export function loadGmaps(key) {
  if (!key) return Promise.resolve(null);
  if (window.google?.maps?.places) return Promise.resolve(window.google);
  if (loader) return loader;
  loader = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src =
      "https://maps.googleapis.com/maps/api/js?key=" +
      `${encodeURIComponent(key)}&libraries=places`;
    s.async = true;
    s.defer = true;
    s.onload = () => resolve(window.google);
    s.onerror = () => {
      loader = null;
      reject(new Error("Couldn't load Google Maps."));
    };
    document.head.appendChild(s);
  });
  return loader;
}

/** Live place predictions for a query — the caller needs the status as
 *  much as the rows: "ok" answered with picks, "empty" answered with
 *  none, "down" means Places can't answer at all (no key, blocked
 *  script, key without the Places product, or a stubbed service that
 *  resolves undefined). Rows keep their raw prediction (`_prediction`)
 *  so `placeDetails` can resolve new-API picks. */
export async function placePredictions(key, input) {
  const fail = { status: "down", list: [] };
  const g = await loadGmaps(key).catch(() => null);
  if (!g || !input.trim()) return fail;
  const places = g.maps.places ?? {};
  // New Places API — the only one keys created after March 2025 get.
  if (
    typeof places.AutocompleteSuggestion
      ?.fetchAutocompleteSuggestions === "function"
  ) {
    try {
      const res = await places.AutocompleteSuggestion
        .fetchAutocompleteSuggestions({ input: input.trim() });
      if (!res) return fail;
      const list = (res.suggestions ?? [])
        .map((s) => s.placePrediction)
        .filter(Boolean)
        .slice(0, 8)
        .map((p) => ({
          place_id: p.placeId,
          main: p.mainText?.text ?? p.text?.text ?? "",
          secondary: p.secondaryText?.text ?? "",
          description: p.text?.text ?? "",
          _prediction: p,
        }));
      return { status: list.length ? "ok" : "empty", list };
    } catch (err) {
      return {
        status: err?.code === "ZERO_RESULTS" ? "empty" : "down",
        list: [],
      };
    }
  }
  if (typeof places.AutocompleteService !== "function") return fail;
  let res;
  try {
    const svc = new places.AutocompleteService();
    res = await svc.getPlacePredictions?.({ input: input.trim() });
  } catch (err) {
    return {
      status: err?.code === "ZERO_RESULTS" ? "empty" : "down",
      list: [],
    };
  }
  if (!res) return fail;
  const list = (res.predictions ?? []).slice(0, 8).map((p) => ({
    place_id: p.place_id,
    main: p.structured_formatting?.main_text ?? p.description,
    secondary: p.structured_formatting?.secondary_text ?? "",
    description: p.description,
  }));
  return { status: list.length ? "ok" : "empty", list };
}

/** Resolve a prediction row (from placePredictions) to an address +
 *  coordinates. */
export async function placeDetails(key, prediction) {
  const g = await loadGmaps(key).catch(() => null);
  if (!g || !prediction) return null;
  const places = g.maps.places ?? {};
  // New API — resolve straight off the prediction object.
  if (prediction._prediction) {
    if (typeof places.Place !== "function") return null;
    let res;
    try {
      res = await prediction._prediction
        .toPlace?.()
        .fetchFields?.({
          fields: ["id", "formattedAddress", "location"],
        });
    } catch {
      res = null;
    }
    if (!res?.place?.location) return null;
    return {
      placeId: res.place.id ?? prediction.place_id,
      address: res.place.formattedAddress ?? "",
      lat: res.place.location.lat(),
      lng: res.place.location.lng(),
    };
  }
  if (typeof places.PlacesService !== "function") return null;
  const svc = new places.PlacesService(document.createElement("div"));
  const res =
    (await svc
      .getDetails?.({
        placeId: prediction.place_id,
        fields: ["formatted_address", "geometry", "place_id"],
      })
      ?.catch(() => null)) ?? null;
  if (!res?.geometry?.location) return null;
  return {
    placeId: res.place_id ?? prediction.place_id,
    address: res.formatted_address ?? "",
    lat: res.geometry.location.lat(),
    lng: res.geometry.location.lng(),
  };
}

/** Device position — null when geolocation is unavailable/denied. */
export function currentPosition(timeoutMs = 8000) {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) =>
        resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve(null),
      { timeout: timeoutMs, maximumAge: 60000 }
    );
  });
}

/** Driving estimate origin → destination. Returns
 *  {seconds, meters} or null (no key / unreachable / no route). */
export async function estimateRoute(key, origin, dest) {
  const g = await loadGmaps(key).catch(() => null);
  if (!g || !origin || !dest) return null;
  if (typeof g.maps.DirectionsService !== "function") return null;
  const svc = new g.maps.DirectionsService();
  const res =
    (await svc
      .route?.({
        origin,
        destination: dest,
        travelMode: g.maps.TravelMode.DRIVING,
        drivingOptions: {
          departureTime: new Date(),
          trafficModel: g.maps.DrivingModel?.BEST_GUESS ?? "bestguess",
        },
      })
      ?.catch(() => null)) ?? null;
  const leg = res?.routes?.[0]?.legs?.[0];
  if (!leg) return null;
  return {
    seconds:
      leg.duration_in_traffic?.value ?? leg.duration?.value ?? null,
    meters: leg.distance?.value ?? null,
  };
}

/** Deep link that opens turn-by-turn directions to the drop-off. */
export function mapsDirUrl(lat, lng) {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
}

/** "3 min" / "1 h 12 min" — compact duration for ETA comparisons. */
export function fmtDuration(seconds) {
  if (seconds == null) return "—";
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return `${h} h ${m % 60} min`;
}
