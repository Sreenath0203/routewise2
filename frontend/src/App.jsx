import { useEffect, useMemo, useState } from "react";
import axios from "axios";
import {
  GoogleMap,
  InfoWindowF,
  MarkerF,
  PolylineF,
  useJsApiLoader,
} from "@react-google-maps/api";
import {
  Activity, AlertTriangle, Bell, CheckCircle2, ChevronDown,
  Clock3, CloudRain, Fuel, MapPin, Navigation,
  Route, Search, Settings, ShieldCheck, Truck,
  Menu, X, ArrowUpRight
} from "lucide-react";
import "./App.css";

const API_URL = "http://127.0.0.1:8000/api/routes/generate/";
const MAPS_KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || "";
const GEOAPIFY_KEY = import.meta.env.VITE_GEOAPIFY_API_KEY || "";

const ROUTE_COLORS = ["#16a36a", "#3485e8", "#e69a36"];

const RISK_COLORS = {
  LOW: "#16a36a",
  MODERATE: "#e5ad32",
  HIGH: "#ed852c",
  SEVERE: "#e34e4e",
  NO_TRAVEL: "#991b1b",
  UNKNOWN: "#7b8794",
};

const navigation = [
  { label: "Overview", icon: Activity },
  { label: "Route Planner", icon: Route },
  { label: "Weather Intelligence", icon: CloudRain },
  { label: "Truck Profile", icon: Truck },
  { label: "Road Alerts", icon: AlertTriangle },
  { label: "Fuel Stops", icon: Fuel },
  { label: "Fuel & Toll Expense", icon: Activity },
];

const mapContainerStyle = {
  width: "100%",
  height: "100%",
  minHeight: "430px",
};

const defaultCenter = { lat: 11.0168, lng: 76.9558 };

function decodePolyline(encoded) {
  if (!encoded) return [];

  let index = 0;
  let lat = 0;
  let lng = 0;
  const points = [];

  while (index < encoded.length) {
    let result = 0;
    let shift = 0;
    let byte;

    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);

    lat += result & 1 ? ~(result >> 1) : result >> 1;

    result = 0;
    shift = 0;

    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);

    lng += result & 1 ? ~(result >> 1) : result >> 1;

    points.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }

  return points;
}

function formatDistance(meters) {
  if (meters == null) return "—";
  return `${(meters / 1000).toFixed(2)} km`;
}

function formatDuration(duration) {
  if (!duration) return "—";

  const seconds = Number(String(duration).replace("s", ""));
  if (!Number.isFinite(seconds)) return duration;

  const hours = Math.floor(seconds / 3600);
  const minutes = Math.round((seconds % 3600) / 60);

  return `${hours}h ${minutes}m`;
}

function formatTime(value) {
  if (!value) return "—";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";

  return date.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// Returns a datetime-local value in the browser's local timezone.
function getLocalDateTimeOffset(hours = 0) {
  const date = new Date(Date.now() + hours * 60 * 60 * 1000);
  date.setSeconds(0, 0);
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return localDate.toISOString().slice(0, 16);
}

function getRisk(route) {
  const risks = (route?.checkpoints || [])
    .map(point => point.risk?.overall_risk)
    .filter(Boolean);

  if (!risks.length) return "UNKNOWN";
  if (risks.includes("NO_TRAVEL")) return "NO_TRAVEL";
  if (risks.includes("SEVERE")) return "SEVERE";
  if (risks.includes("HIGH")) return "HIGH";
  if (risks.includes("MODERATE")) return "MODERATE";
  if (risks.includes("UNKNOWN")) return "UNKNOWN";

  return "LOW";
}

function getSafetyScore(route) {
  const averageRisk = route?.risk_summary?.average_risk;
  if (averageRisk == null) return "—";

  const score = Math.round(100 - (averageRisk - 1) * 25);
  return Math.max(0, Math.min(100, score));
}

function riskClass(risk) {
  return String(risk || "unknown")
    .toLowerCase()
    .replaceAll("_", "-")
    .replaceAll(" ", "-");
}

function RiskPill({ risk }) {
  return (
    <span className={`risk-pill ${riskClass(risk)}`}>
      {String(risk || "UNKNOWN").replaceAll("_", " ")}
    </span>
  );
}

// --------------------------------------------------
// FORECAST HELPER
// --------------------------------------------------

function getForecastAtTime(point, targetTime) {
  const series = Array.isArray(point?.weather_forecast)
    ? point.weather_forecast
    : [];

  if (!series.length || !targetTime) return null;

  const target = new Date(targetTime).getTime();
  if (!Number.isFinite(target)) return null;

  let closest = null;
  let smallestDifference = Infinity;

  for (const item of series) {
    const timestamp = new Date(item.forecast_time).getTime();
    if (!Number.isFinite(timestamp)) continue;

    const difference = Math.abs(timestamp - target);

    if (difference < smallestDifference) {
      smallestDifference = difference;
      closest = item;
    }
  }

  // Do not display an observation from a substantially different hour.
  return smallestDifference <= 90 * 60 * 1000 ? closest : null;
}

// Demo-only visual pattern. It never changes backend or live weather data.
const DEMO_RISK_SEQUENCE = ["LOW", "MODERATE", "HIGH", "SEVERE", "NO_TRAVEL"];

function getDemoRisk(index) {
  return DEMO_RISK_SEQUENCE[index % DEMO_RISK_SEQUENCE.length];
}

// --------------------------------------------------
// LIVE GOOGLE MAP
// --------------------------------------------------

function LiveRouteMap({ routes = [], trip, forecastTime = null, demoRiskMode = false }) {
  const [selectedRouteId, setSelectedRouteId] = useState(null);
  const [selectedCheckpoint, setSelectedCheckpoint] = useState(null);

  const { isLoaded, loadError } = useJsApiLoader({
    id: "routewise-google-map",
    googleMapsApiKey: MAPS_KEY,
  });

  const routePaths = useMemo(
    () => routes.map(route => ({
      route,
      path: decodePolyline(route.encoded_polyline),
    })),
    [routes]
  );

  const recommended = routes.find(route => route.is_recommended);

  const activeRoute =
    routes.find(route => String(route.route_id) === String(selectedRouteId)) ||
    recommended ||
    routes[0] ||
    null;

  const activePath =
    routePaths.find(item =>
      String(item.route.route_id) === String(activeRoute?.route_id)
    )?.path || [];

  // Split the selected route polyline into checkpoint-to-checkpoint segments.
  // Each segment inherits the risk calculated at its ending checkpoint.
  const activeRiskSegments = useMemo(() => {
    if (!activeRoute || activePath.length < 2) return [];

    const checkpoints = (activeRoute.checkpoints || [])
      .filter(point =>
        typeof point.latitude === "number" &&
        typeof point.longitude === "number"
      )
      .slice()
      .sort((a, b) => Number(a.distance_miles || 0) - Number(b.distance_miles || 0));

    if (!checkpoints.length) return [];

    const nearestPathIndex = (point, startAt = 0) => {
      let bestIndex = startAt;
      let bestDistance = Infinity;

      for (let i = startAt; i < activePath.length; i += 1) {
        const candidate = activePath[i];
        const latDiff = candidate.lat - point.latitude;
        const lngDiff = candidate.lng - point.longitude;
        const distance = latDiff * latDiff + lngDiff * lngDiff;
        if (distance < bestDistance) {
          bestDistance = distance;
          bestIndex = i;
        }
      }
      return bestIndex;
    };

    const anchors = [{ pathIndex: 0, point: null }];
    let lastIndex = 0;

    checkpoints.forEach(point => {
      const pathIndex = nearestPathIndex(point, lastIndex);
      if (pathIndex > lastIndex) {
        anchors.push({ pathIndex, point });
        lastIndex = pathIndex;
      }
    });

    if (lastIndex < activePath.length - 1) {
      anchors.push({
        pathIndex: activePath.length - 1,
        point: checkpoints[checkpoints.length - 1],
      });
    }

    const segments = [];
    for (let i = 1; i < anchors.length; i += 1) {
      const start = anchors[i - 1].pathIndex;
      const end = anchors[i].pathIndex;
      const checkpoint = anchors[i].point;
      if (!checkpoint || end <= start) continue;

      const forecast = getForecastAtTime(checkpoint, forecastTime);
      const checkpointIndex = checkpoints.indexOf(checkpoint);
      const risk = demoRiskMode
        ? getDemoRisk(checkpointIndex)
        : forecastTime
          ? (forecast?.risk?.overall_risk || "UNKNOWN")
          : (checkpoint.risk?.overall_risk || "UNKNOWN");

      segments.push({
        key: `${checkpoint.checkpoint_number || i}-${start}-${end}`,
        path: activePath.slice(start, end + 1),
        risk,
      });
    }

    return segments;
  }, [activeRoute, activePath, forecastTime, demoRiskMode]);

  function fitAllRoutes(map) {
    if (!window.google || !routePaths.length) return;

    const bounds = new window.google.maps.LatLngBounds();

    routePaths.forEach(({ path }) => {
      path.forEach(point => bounds.extend(point));
    });

    if (!bounds.isEmpty()) map.fitBounds(bounds, 55);
  }

  if (!MAPS_KEY) {
    return (
      <div className="map-preview" style={{ minHeight: 400, padding: 24 }}>
        <MapPin size={32} />
        <h3>Google Maps API key required</h3>
        <p className="muted">
          Configure VITE_GOOGLE_MAPS_API_KEY in frontend/.env.
        </p>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="map-preview" style={{ minHeight: 400, padding: 24 }}>
        <AlertTriangle size={30} />
        <h3>Google Maps could not load</h3>
        <p className="muted">
          Check your API key, Maps JavaScript API and referrer restrictions.
        </p>
      </div>
    );
  }

  if (!isLoaded) {
    return (
      <div className="map-preview" style={{ minHeight: 400 }}>
        Loading map...
      </div>
    );
  }

  return (
    <div style={{ width: "100%" }}>
      {routes.length > 0 && (
        <div style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 8,
          marginBottom: 12,
        }}>
          {routes.map((route, index) => (
            <button
              key={route.route_id}
              type="button"
              onClick={() => {
                setSelectedRouteId(route.route_id);
                setSelectedCheckpoint(null);
              }}
              style={{
                border: String(activeRoute?.route_id) === String(route.route_id)
                  ? `2px solid ${ROUTE_COLORS[index % 3]}`
                  : "1px solid #dce3e9",
                background: "#fff",
                color: "#263445",
                borderRadius: 9,
                padding: "8px 12px",
                cursor: "pointer",
                fontWeight: 600,
              }}
            >
              <span style={{
                display: "inline-block",
                width: 9,
                height: 9,
                borderRadius: "50%",
                background: ROUTE_COLORS[index % 3],
                marginRight: 7,
              }} />

              Route {index + 1}
              {route.is_recommended ? " · Recommended" : ""}
            </button>
          ))}
        </div>
      )}

      <div style={{
        height: 480,
        width: "100%",
        borderRadius: 12,
        overflow: "hidden",
        border: "1px solid #dce3e9",
      }}>
        <GoogleMap
          mapContainerStyle={mapContainerStyle}
          center={activePath[0] || defaultCenter}
          zoom={7}
          onLoad={fitAllRoutes}
          options={{
            mapTypeControl: false,
            streetViewControl: false,
            fullscreenControl: true,
            clickableIcons: false,
            gestureHandling: "greedy",
          }}
        >
          {routePaths.map(({ route, path }, index) => {
            const isActive =
              String(route.route_id) === String(activeRoute?.route_id);

            // Keep alternative routes visible, while the selected route is
            // drawn as risk-coloured checkpoint segments below.
            if (isActive && activeRiskSegments.length > 0) {
              return (
                <PolylineF
                  key={`active-route-underlay-${route.route_id}`}
                  path={path}
                  options={{
                    strokeColor: "#64748b",
                    strokeOpacity: 0.28,
                    strokeWeight: 5,
                    zIndex: 1,
                  }}
                />
              );
            }

            return (
              <PolylineF
                key={route.route_id}
                path={path}
                options={{
                  strokeColor: ROUTE_COLORS[index % 3],
                  strokeOpacity: isActive ? 1 : 0.48,
                  strokeWeight: isActive ? 7 : 4,
                  zIndex: isActive ? 2 : 1,
                }}
              />
            );
          })}

          {activeRiskSegments.map(segment => (
            <PolylineF
              key={segment.key}
              path={segment.path}
              options={{
                strokeColor: RISK_COLORS[segment.risk] || RISK_COLORS.UNKNOWN,
                strokeOpacity: 1,
                strokeWeight: 7,
                zIndex: 5,
              }}
            />
          ))}

          {activePath.length > 0 && (
            <>
              <MarkerF
                position={activePath[0]}
                title="Origin"
                label="A"
              />

              <MarkerF
                position={activePath[activePath.length - 1]}
                title="Destination"
                label="B"
              />
            </>
          )}

          {(activeRoute?.checkpoints || []).map((point, index) => {
            if (
              typeof point.latitude !== "number" ||
              typeof point.longitude !== "number"
            ) return null;

            const forecast = getForecastAtTime(point, forecastTime);

            const risk = demoRiskMode
              ? getDemoRisk(index)
              : forecastTime
                ? (forecast?.risk?.overall_risk || "UNKNOWN")
                : (point.risk?.overall_risk || "UNKNOWN");

            const weather = forecast || point.weather || {};

            return (
              <MarkerF
                key={`${activeRoute.route_id}-${point.checkpoint_number || index}`}
                position={{
                  lat: point.latitude,
                  lng: point.longitude,
                }}
                title={`Checkpoint ${index + 1}: ${risk}`}
                icon={{
                  path: window.google.maps.SymbolPath.CIRCLE,
                  fillColor: RISK_COLORS[risk] || RISK_COLORS.UNKNOWN,
                  fillOpacity: 1,
                  strokeColor: "#fff",
                  strokeWeight: 2,
                  scale: 8,
                }}
                onClick={() => setSelectedCheckpoint({
                  point,
                  weather,
                  risk,
                  forecastTime: forecast?.forecast_time || null,
                })}
              />
            );
          })}

          {selectedCheckpoint && (
            <InfoWindowF
              position={{
                lat: selectedCheckpoint.point.latitude,
                lng: selectedCheckpoint.point.longitude,
              }}
              onCloseClick={() => setSelectedCheckpoint(null)}
            >
              <div style={{
                width: 230,
                padding: "4px 2px 2px",
                color: "#263445",
                background: "#ffffff",
                fontFamily: "Arial, sans-serif",
                fontSize: 13,
                lineHeight: 1.4,
              }}>
                <div style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                  paddingBottom: 10,
                  marginBottom: 8,
                  borderBottom: "1px solid #e8edf2",
                }}>
                  <strong style={{ color: "#172b3d", fontSize: 15 }}>
                    Checkpoint {selectedCheckpoint.point.checkpoint_number}
                  </strong>
                  <span style={{
                    display: "inline-flex",
                    alignItems: "center",
                    padding: "4px 9px",
                    borderRadius: 20,
                    background: `${RISK_COLORS[selectedCheckpoint.risk] || "#16a36a"}18`,
                    color: RISK_COLORS[selectedCheckpoint.risk] || "#16a36a",
                    fontSize: 11,
                    fontWeight: 700,
                    letterSpacing: 0.3,
                  }}>
                    {selectedCheckpoint.risk}
                  </span>
                </div>

                <div style={{ display: "grid", gap: 8 }}>
                  {[
                    ["Distance", `${selectedCheckpoint.point.distance_miles} miles`],
                    ["Arrival", formatTime(selectedCheckpoint.point.estimated_arrival)],
                    ...(selectedCheckpoint.forecastTime ? [["Forecast", formatTime(selectedCheckpoint.forecastTime)]] : []),
                    ["Wind", `${selectedCheckpoint.weather.wind_speed ?? "—"} mph`],
                    ["Rain", `${selectedCheckpoint.weather.rain_inches_per_hour ?? "—"} in/hr`],
                    ["Snow", `${selectedCheckpoint.weather.snow_inches_per_hour ?? "—"} in/hr`],
                  ].map(([label, value]) => (
                    <div key={label} style={{
                      display: "flex",
                      alignItems: "baseline",
                      justifyContent: "space-between",
                      gap: 12,
                    }}>
                      <span style={{ color: "#748293" }}>{label}</span>
                      <strong style={{
                        color: "#263445",
                        fontWeight: 600,
                        textAlign: "right",
                      }}>{value}</strong>
                    </div>
                  ))}
                </div>
              </div>
            </InfoWindowF>
          )}
        </GoogleMap>
      </div>

      <p className="muted small" style={{ margin: "10px 2px 0" }}>
        Selected-route segments are coloured by the weather risk at the
        checkpoint ending each segment. Colours follow the selected forecast hour.
      </p>

      <div style={{
        display: "flex",
        flexWrap: "wrap",
        gap: 14,
        padding: "12px 2px",
        fontSize: 12,
      }}>
        {Object.entries(RISK_COLORS).map(([risk, color]) => (
          <span
            key={risk}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
            }}
          >
            <i style={{
              width: 9,
              height: 9,
              borderRadius: "50%",
              background: color,
            }} />

            {risk.replaceAll("_", " ")}
          </span>
        ))}
      </div>
    </div>
  );
}

// --------------------------------------------------
// COMMON STAT CARD
// --------------------------------------------------

function Stat({ icon: Icon, label, value, note }) {
  return (
    <div className="panel stat-card">
      <div className="stat-top">
        <span>{label}</span>
        <Icon size={19} />
      </div>

      <strong>{value}</strong>
      <p className="muted small">{note}</p>
    </div>
  );
}

// --------------------------------------------------
// OVERVIEW
// --------------------------------------------------

function Overview({ setPage, routes, trip }) {
  const recommended = routes.find(route => route.is_recommended) || null;
  const risk = recommended ? getRisk(recommended) : "—";

  return (
    <>
      <div className="welcome-row">
        <div>
          <p className="eyebrow">FLEET INTELLIGENCE</p>
          <h1>Good morning, Dispatcher</h1>
          <p className="muted">
            Plan safer journeys with weather intelligence.
          </p>
        </div>

        <button
          className="primary-button"
          onClick={() => setPage("Route Planner")}
        >
          <Route size={17} /> Plan a route
        </button>
      </div>

      <div className="stats-grid">
        <Stat
          icon={Route}
          label="Routes evaluated"
          value={String(routes.length).padStart(2, "0")}
          note={routes.length ? "Actual API alternatives" : "Generate a route to begin"}
        />

        <Stat
          icon={ShieldCheck}
          label="Recommended safety"
          value={recommended ? `${getSafetyScore(recommended)}/100` : "—"}
          note={recommended ? `${risk} risk · Indicative score` : "Awaiting assessment"}
        />

        <Stat
          icon={Clock3}
          label="Estimated journey"
          value={recommended ? formatDuration(recommended.duration) : "—"}
          note="Recommended route travel time"
        />

        <Stat
          icon={CloudRain}
          label="Weather condition"
          value={recommended ? `${risk} risk` : "Awaiting data"}
          note="Backend weather assessment"
        />
      </div>

      <div className="section-heading">
        <div>
          <h2>Route intelligence</h2>
          <p className="muted">
            {trip
              ? `${trip.origin} → ${trip.destination}`
              : "Generate a journey to begin"}
          </p>
        </div>

        <button
          className="text-button"
          onClick={() => setPage("Route Planner")}
        >
          View planner <ArrowUpRight size={15} />
        </button>
      </div>

      <div className="panel map-panel">
        <div className="panel-heading">
          <div>
            <h3>Live route overview</h3>
            <p className="muted small">
              Route alternatives and weather checkpoints
            </p>
          </div>

          <span className="live-label">
            <span /> Google Maps
          </span>
        </div>

        <LiveRouteMap routes={routes} trip={trip} />
      </div>

      {recommended && (
        <div
          className="panel recommendation-panel"
          style={{ marginTop: 22 }}
        >
          <div className="panel-heading">
            <h3>Recommended route</h3>
            <ShieldCheck className="green-icon" size={21} />
          </div>

          <div className="recommendation-score">
            <div className="score-ring">
              <strong>{getSafetyScore(recommended)}</strong>
              <span>/100</span>
            </div>

            <div>
              <RiskPill risk={risk} />
              <h2>Route {recommended.recommendation_rank}</h2>
              <p className="muted small">Best assessed option</p>
            </div>
          </div>

          <div className="detail-row">
            <span>Distance</span>
            <strong>{formatDistance(recommended.distance_meters)}</strong>
          </div>

          <div className="detail-row">
            <span>Travel time</span>
            <strong>{formatDuration(recommended.duration)}</strong>
          </div>

          <div className="detail-row">
            <span>Severe-risk miles</span>
            <strong>
              {recommended.risk_summary?.severe_miles ?? "—"} miles
            </strong>
          </div>

          <p className="muted small">
            Safety score is indicative, not a certified road-safety rating.
          </p>
        </div>
      )}

      {routes.length > 0 && (
        <div className="panel" style={{ marginTop: 22, padding: 20 }}>
          <div className="panel-heading">
            <div>
              <h3>Why this route is recommended</h3>
              <p className="muted small">Backend recommendation using the live weather-risk assessment.</p>
            </div>
            <ShieldCheck className="green-icon" size={21} />
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 12, margin: "16px 0" }}>
            {[
              ["1", "Fewest severe-risk miles", "NO TRAVEL miles are treated conservatively as severe-or-worse."],
              ["2", "Fewest high-risk miles", "Prefer routes with less high-risk exposure."],
              ["3", "Lowest average risk", "Compare the average checkpoint risk score."],
              ["4", "Shortest travel time", "Used after the risk criteria."],
            ].map(([number, title, description]) => (
              <div key={number} style={{ background: "#f7f9fa", borderRadius: 10, padding: 14 }}>
                <div style={{ color: "#16845b", fontWeight: 800, fontSize: 12 }}>PRIORITY {number}</div>
                <strong style={{ display: "block", margin: "6px 0" }}>{title}</strong>
                <p className="muted small" style={{ margin: 0 }}>{description}</p>
              </div>
            ))}
          </div>

          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left", fontSize: 13, minWidth: 560 }}>
              <thead><tr>{["Route", "Severe-or-worse mi", "High-risk mi", "Average risk", "Travel time", "Status"].map(label => <th key={label} style={{ padding: 10, background: "#f7f9fa", whiteSpace: "nowrap" }}>{label}</th>)}</tr></thead>
              <tbody>
                {[...routes].sort((a, b) => Number(a.recommendation_rank || 999) - Number(b.recommendation_rank || 999)).map((route, index) => (
                  <tr key={route.route_id || index} style={{ background: route.is_recommended ? "#f0f8f4" : "transparent" }}>
                    <td style={{ padding: 10, borderBottom: "1px solid #eef1f3", fontWeight: 700 }}>Route {route.recommendation_rank || index + 1}</td>
                    <td style={{ padding: 10, borderBottom: "1px solid #eef1f3" }}>{route.risk_summary?.severe_miles ?? "—"}</td>
                    <td style={{ padding: 10, borderBottom: "1px solid #eef1f3" }}>{route.risk_summary?.high_miles ?? "—"}</td>
                    <td style={{ padding: 10, borderBottom: "1px solid #eef1f3" }}>{route.risk_summary?.average_risk == null ? "—" : Number(route.risk_summary.average_risk).toFixed(2)}</td>
                    <td style={{ padding: 10, borderBottom: "1px solid #eef1f3" }}>{formatDuration(route.duration)}</td>
                    <td style={{ padding: 10, borderBottom: "1px solid #eef1f3" }}>{route.is_recommended ? <span className="recommended-tag">Recommended</span> : <span className="muted small">Alternative</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small" style={{ marginTop: 12 }}>Routes with incomplete weather coverage may be treated conservatively by the backend. The table shows backend arrival-time assessment; Demo Risk mode is for visual demonstration only.</p>
        </div>
      )}

      <div className="section-heading">
        <div>
          <h2>Alternative routes</h2>
          <p className="muted">
            Actual route alternatives from the backend
          </p>
        </div>
      </div>

      <div className="route-cards">
        {routes.length ? routes.map((route, index) => (
          <div
            className="panel route-card"
            key={route.route_id || index}
          >
            <div className="route-card-top">
              <strong>
                Route {route.recommendation_rank || index + 1}
              </strong>

              {route.is_recommended && (
                <span className="recommended-tag">Recommended</span>
              )}
            </div>

            <div className="route-card-values">
              <strong>{formatDistance(route.distance_meters)}</strong>
              <span>{formatDuration(route.duration)}</span>
            </div>

            <div className="route-card-bottom">
              <RiskPill risk={getRisk(route)} />

              <span className="muted small">
                Indicative score: {getSafetyScore(route)}
              </span>
            </div>
          </div>
        )) : (
          <p className="muted">No routes generated yet.</p>
        )}
      </div>
    </>
  );
}

// --------------------------------------------------
// GEOAPIFY PLACE AUTOCOMPLETE
// --------------------------------------------------

function PlaceAutocomplete({ label, value, onChange, placeholder, theme = "light" }) {
  const [suggestions, setSuggestions] = useState([]);
  const [isOpen, setIsOpen] = useState(false);
  const [isActive, setIsActive] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [lookupError, setLookupError] = useState("");
  const [hasSelectedPlace, setHasSelectedPlace] = useState(false);

  useEffect(() => {
    const query = value.trim();

    // Do not search or display suggestions until the user clicks/focuses this field.
    if (!isActive || hasSelectedPlace || query.length < 3 || !GEOAPIFY_KEY) {
      setSuggestions([]);
      setIsOpen(false);
      setIsLoading(false);
      return undefined;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setIsLoading(true);
      setLookupError("");

      try {
        const params = new URLSearchParams({
          text: query,
          filter: "countrycode:in",
          limit: "6",
          lang: "en",
          format: "json",
          apiKey: GEOAPIFY_KEY,
        });

        const response = await fetch(
          `https://api.geoapify.com/v1/geocode/autocomplete?${params.toString()}`,
          { signal: controller.signal }
        );

        if (!response.ok) {
          throw new Error(`Place search failed (${response.status}). Check your Geoapify key and daily quota.`);
        }

        const data = await response.json();
        const results = Array.isArray(data.results) ? data.results : [];
        setSuggestions(results.filter(item => item.formatted));
        setIsOpen(true);
      } catch (err) {
        if (err.name !== "AbortError") {
          setSuggestions([]);
          setIsOpen(false);
          setLookupError(err.message || "Unable to load place suggestions.");
        }
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }, 250);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [value, hasSelectedPlace, isActive]);

  function activateField() {
    setHasSelectedPlace(false);
    setIsActive(true);
    setLookupError("");
  }

  function handleChange(event) {
    setHasSelectedPlace(false);
    setIsActive(true);
    setLookupError("");
    onChange(event.target.value);
  }

  function closeSuggestions() {
    setIsActive(false);
    setIsOpen(false);
  }

  function choosePlace(place) {
    onChange(place.formatted);
    setHasSelectedPlace(true);
    setSuggestions([]);
    setIsOpen(false);
    setIsActive(false);
    setLookupError("");
  }

  return (
    <label>
      {label}
      <div style={{ position: "relative", width: "100%" }}>
        <input
          value={value}
          onChange={handleChange}
          onClick={activateField}
          onFocus={activateField}
          onBlur={() => setTimeout(closeSuggestions, 160)}
          placeholder={placeholder}
          autoComplete="off"
          required
          aria-autocomplete="list"
          aria-expanded={isOpen}
        />

        {isLoading && isActive && (
          <span style={{
            position: "absolute",
            right: 12,
            top: "50%",
            transform: "translateY(-50%)",
            color: "#7b8794",
            fontSize: 12,
            pointerEvents: "none",
          }}>
            Searching...
          </span>
        )}

        {isActive && isOpen && suggestions.length > 0 && (
          <div
            role="listbox"
            style={{
              position: "relative",
              zIndex: 2,
              width: "100%",
              boxSizing: "border-box",
              marginTop: 7,
              background: theme === "dark" ? "#1b2a40" : "#fff",
              border: `1px solid ${theme === "dark" ? "#34465e" : "#dce3e9"}`,
              borderRadius: 10,
              boxShadow: "0 8px 20px rgba(20, 35, 50, 0.12)",
              maxHeight: 220,
              overflowY: "auto",
            }}
          >
            {suggestions.map((place, index) => (
              <button
                key={`${place.place_id || place.formatted}-${index}`}
                type="button"
                role="option"
                aria-selected="false"
                onMouseDown={event => event.preventDefault()}
                onClick={() => choosePlace(place)}
                style={{
                  display: "block",
                  width: "100%",
                  padding: "11px 13px",
                  border: 0,
                  borderBottom: index === suggestions.length - 1 ? 0 : `1px solid ${theme === "dark" ? "#34465e" : "#edf1f4"}`,
                  background: theme === "dark" ? "#1b2a40" : "#fff",
                  color: theme === "dark" ? "#e5edf7" : "#263445",
                  textAlign: "left",
                  cursor: "pointer",
                  fontSize: 13,
                  lineHeight: 1.45,
                }}
                onMouseEnter={event => { event.currentTarget.style.background = theme === "dark" ? "#263a55" : "#f4f8f7"; }}
                onMouseLeave={event => { event.currentTarget.style.background = theme === "dark" ? "#1b2a40" : "#fff"; }}
              >
                <span style={{ display: "block", fontWeight: 600 }}>
                  {place.address_line1 || place.name || place.city || place.formatted}
                </span>
                <span style={{ display: "block", color: theme === "dark" ? "#a8b7ca" : "#7b8794", fontSize: 11 }}>
                  {place.address_line2 || place.formatted}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
      {!GEOAPIFY_KEY && (
        <span className="muted small">Add VITE_GEOAPIFY_API_KEY to frontend/.env to enable place suggestions.</span>
      )}
      {lookupError && (
        <span className="error-message" style={{ display: "block", marginTop: 6 }}>
          {lookupError}
        </span>
      )}
      {isActive && GEOAPIFY_KEY && !lookupError && value.trim().length >= 3 && !hasSelectedPlace && !isLoading && suggestions.length === 0 && (
        <span className="muted small">No matching places found. You can keep typing.</span>
      )}
    </label>
  );
}

// --------------------------------------------------
// ROUTE PLANNER
// --------------------------------------------------

function RoutePlanner({ routes, setRoutes, trip, setTrip, truckProfile, appSettings }) {
  const [origin, setOrigin] = useState("Coimbatore, Tamil Nadu");
  const [destination, setDestination] = useState("Bengaluru, Karnataka");
  const [weight, setWeight] = useState(truckProfile?.loadWeight || "35000");
  const [interval, setInterval] = useState(appSettings?.defaultCheckpointInterval || "25");
  const [departure, setDeparture] = useState(() => getLocalDateTimeOffset(1));
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (truckProfile?.loadWeight) setWeight(String(truckProfile.loadWeight));
  }, [truckProfile?.loadWeight]);

  useEffect(() => {
    if (appSettings?.defaultCheckpointInterval) {
      setInterval(String(appSettings.defaultCheckpointInterval));
    }
  }, [appSettings?.defaultCheckpointInterval]);

  async function submit(e) {
    e.preventDefault();

    setMessage("");
    setError("");

    const departureDate = new Date(departure);
    if (!departure || Number.isNaN(departureDate.getTime()) || departureDate <= new Date()) {
      setError("Please choose a departure date and time in the future.");
      return;
    }

    setLoading(true);

    try {
      const payload = {
        origin: origin.trim(),
        destination: destination.trim(),
        departure_datetime: new Date(departure).toISOString(),
        load_weight_lbs: weight,
        checkpoint_interval_miles: Number(interval),
      };

      const response = await axios.post(API_URL, payload);
      const data = response.data;

      if (!data.success) {
        throw new Error(data.message || "Could not generate routes.");
      }

      setRoutes(data.routes || []);
      setTrip(data.trip || payload);

      setMessage(
        `${data.route_count} route alternatives generated successfully.`
      );
    } catch (err) {
      const backendMessage =
        err.response?.data?.message ||
        err.response?.data?.errors ||
        err.message;

      setError(
        typeof backendMessage === "string"
          ? backendMessage
          : JSON.stringify(backendMessage)
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <div className="welcome-row">
        <div>
          <p className="eyebrow">JOURNEY MANAGEMENT</p>
          <h1>Route Planner</h1>
          <p className="muted">
            Configure your journey and evaluate alternative routes.
          </p>
        </div>
      </div>

      <div className="planner-layout">
        <form className="panel planner-form" onSubmit={submit}>
          <h3>Trip details</h3>

          <PlaceAutocomplete
            label="Origin"
            value={origin}
            onChange={setOrigin}
            placeholder="Type a city or address in India"
            theme={appSettings?.theme || "light"}
          />

          <PlaceAutocomplete
            label="Destination"
            value={destination}
            onChange={setDestination}
            placeholder="Type a city or address in India"
            theme={appSettings?.theme || "light"}
          />

          <label>
            Departure date & time
            <input
              type="datetime-local"
              value={departure}
              min={getLocalDateTimeOffset(0)}
              onChange={e => setDeparture(e.target.value)}
              required
            />
          </label>

          <label>
            Load weight (lbs)
            <input
              type="number"
              min="1"
              value={weight}
              onChange={e => setWeight(e.target.value)}
              required
            />
          </label>

          <label>
            Weather checkpoint interval
            <select
              value={interval}
              onChange={e => setInterval(e.target.value)}
            >
              <option value="10">Every 10 miles</option>
              <option value="25">Every 25 miles</option>
              <option value="50">Every 50 miles</option>
            </select>
          </label>

          <button
            className="primary-button full-button"
            type="submit"
            disabled={loading}
          >
            <Navigation size={17} />
            {loading ? "Generating routes..." : "Generate routes"}
          </button>

          {loading && (
            <p className="muted small">
              Contacting Google Routes and Open-Meteo...
            </p>
          )}

          {message && <p className="success-message">{message}</p>}
          {error && <p className="error-message">{error}</p>}
        </form>

        <div className="panel planner-map">
          <h3>Live route map</h3>
          <LiveRouteMap routes={routes} trip={trip} />
        </div>
      </div>

      {routes.length > 0 && (
        <div
          className="panel"
          style={{ marginTop: 24, padding: 20 }}
        >
          <h3>Generated route results</h3>

          {routes.map((route, index) => (
            <div
              key={route.route_id || index}
              style={{
                padding: "16px 0",
                borderBottom: "1px solid #e8edf0",
              }}
            >
              <div style={{
                display: "flex",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: 10,
              }}>
                <strong>
                  Route {route.recommendation_rank || index + 1}
                  {route.is_recommended ? " · Recommended" : ""}
                </strong>

                <RiskPill risk={getRisk(route)} />
              </div>

              {[
                ["Distance", formatDistance(route.distance_meters)],
                ["Travel time", formatDuration(route.duration)],
                ["Safety score", `${getSafetyScore(route)}/100`],
                ["Severe-risk miles", route.risk_summary?.severe_miles ?? "—"],
                ["High-risk miles", route.risk_summary?.high_miles ?? "—"],
                ["Unknown miles", route.risk_summary?.unknown_miles ?? "—"],
              ].map(([label, value]) => (
                <div className="detail-row" key={label}>
                  <span>{label}</span>
                  <strong>{value}</strong>
                </div>
              ))}

              <h4 style={{ marginTop: 18 }}>
                Weather checkpoints ({route.checkpoints?.length || 0})
              </h4>

              <div style={{ overflowX: "auto" }}>
                <table style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  fontSize: 13,
                  textAlign: "left",
                }}>
                  <thead>
                    <tr>
                      {[
                        "Distance", "Arrival", "Wind",
                        "Rain", "Snow", "Risk",
                      ].map(label => (
                        <th
                          key={label}
                          style={{
                            padding: 10,
                            borderBottom: "1px solid #e8edf0",
                          }}
                        >
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>

                  <tbody>
                    {(route.checkpoints || []).map((point, i) => {
                      const weather = point.weather || {};
                      const risk = point.risk?.overall_risk || "UNKNOWN";

                      return (
                        <tr key={point.checkpoint_number || i}>
                          <td style={{ padding: 10 }}>
                            {point.distance_miles ?? "—"} mi
                            {point.is_destination ? " · Destination" : ""}
                          </td>

                          <td style={{ padding: 10 }}>
                            {formatTime(point.estimated_arrival)}
                          </td>

                          <td style={{ padding: 10 }}>
                            {weather.wind_speed ?? "—"} mph
                          </td>

                          <td style={{ padding: 10 }}>
                            {weather.rain_inches_per_hour ?? "—"} in/hr
                          </td>

                          <td style={{ padding: 10 }}>
                            {weather.snow_inches_per_hour ?? "—"} in/hr
                          </td>

                          <td style={{ padding: 10 }}>
                            <RiskPill risk={risk} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

// --------------------------------------------------
// WEATHER INTELLIGENCE
// --------------------------------------------------

function WeatherIntelligence({ routes, trip, theme = "light" }) {
  const initialRoute =
    routes.find(route => route.is_recommended) || routes[0] || null;

  const [selectedRouteId, setSelectedRouteId] = useState(
    initialRoute?.route_id ?? ""
  );

  const [forecastHourIndex, setForecastHourIndex] = useState(0);
  const [demoRiskMode, setDemoRiskMode] = useState(false);

  const selectedRoute =
    routes.find(route =>
      String(route.route_id) === String(selectedRouteId)
    ) || initialRoute;

  const checkpoints = selectedRoute?.checkpoints || [];

  // Use the hourly series from the first checkpoint that has forecast data.
  const forecastHours =
    checkpoints.find(point => point.weather_forecast?.length)
      ?.weather_forecast || [];

  const maxForecastIndex = Math.max(0, forecastHours.length - 1);
  const safeHourIndex = Math.min(forecastHourIndex, maxForecastIndex);

  const selectedForecastTime =
    forecastHours[safeHourIndex]?.forecast_time || null;

  // Match the selected time against each checkpoint's own forecast series.
  const selectedWeather = checkpoints.map((point, index) => ({
    point,
    forecast: getForecastAtTime(point, selectedForecastTime),
    risk: demoRiskMode
      ? getDemoRisk(index)
      : (getForecastAtTime(point, selectedForecastTime)?.risk?.overall_risk || "UNKNOWN"),
  }));

  const forecastAvailable = selectedWeather.filter(
    item => item.forecast
  );

  const forecastRiskCounts = {
    LOW: 0,
    MODERATE: 0,
    HIGH: 0,
    SEVERE: 0,
    NO_TRAVEL: 0,
    UNKNOWN: 0,
  };

  selectedWeather.forEach(({ risk }) => {
    forecastRiskCounts[risk] = (forecastRiskCounts[risk] || 0) + 1;
  });

  const highestForecastRisk = [
    "NO_TRAVEL",
    "SEVERE",
    "HIGH",
    "MODERATE",
    "LOW",
    "UNKNOWN",
  ].find(risk => forecastRiskCounts[risk] > 0) || "UNKNOWN";

  const averageForecastWind = forecastAvailable.length
    ? (
        forecastAvailable.reduce(
          (sum, item) =>
            sum + Number(item.forecast.wind_speed || 0),
          0
        ) / forecastAvailable.length
      ).toFixed(1)
    : "—";

  const averageForecastRain = forecastAvailable.length
    ? (
        forecastAvailable.reduce(
          (sum, item) =>
            sum + Number(item.forecast.rain_inches_per_hour || 0),
          0
        ) / forecastAvailable.length
      ).toFixed(3)
    : "—";

  // Original arrival-time weather data.
  const available = checkpoints.filter(
    point =>
      point.weather_status === "available" && point.weather
  );

  const unavailable = checkpoints.length - available.length;

  const riskCounts = {
    LOW: 0,
    MODERATE: 0,
    HIGH: 0,
    SEVERE: 0,
    NO_TRAVEL: 0,
    UNKNOWN: 0,
  };

  checkpoints.forEach(point => {
    const risk = point.risk?.overall_risk || "UNKNOWN";
    riskCounts[risk] = (riskCounts[risk] || 0) + 1;
  });

  const averageWind = available.length
    ? (
        available.reduce(
          (sum, point) =>
            sum + Number(point.weather.wind_speed || 0),
          0
        ) / available.length
      ).toFixed(1)
    : "—";

  const averageRain = available.length
    ? (
        available.reduce(
          (sum, point) =>
            sum + Number(point.weather.rain_inches_per_hour || 0),
          0
        ) / available.length
      ).toFixed(3)
    : "—";

  const highestWind = available.length
    ? Math.max(
        ...available.map(point =>
          Number(point.weather.wind_speed || 0)
        )
      ).toFixed(1)
    : "—";

  const isDark = theme === "dark";

  const cardStyle = {
    background: isDark ? "#1b2a40" : "#ffffff",
    border: `1px solid ${isDark ? "#34465e" : "#e7ebef"}`,
    borderRadius: 12,
    padding: 18,
    minWidth: 0,
    color: isDark ? "#e5edf7" : "#1c2b39",
  };

  const labelStyle = {
    color: isDark ? "#a8b7ca" : "#7b8794",
    fontSize: 12,
    marginBottom: 10,
  };

  const valueStyle = {
    fontSize: 26,
    fontWeight: 700,
    color: isDark ? "#f1f5f9" : "#1c2b39",
  };

  const selectedTimeLabel = selectedForecastTime
    ? formatTime(selectedForecastTime)
    : "Forecast unavailable";

  return (
    <>
      <div className="welcome-row">
        <div>
          <p className="eyebrow">WEATHER MONITORING</p>
          <h1>Weather Intelligence</h1>
          <p className="muted">
            Explore hourly weather exposure across your journey.
          </p>
        </div>

        {routes.length > 0 && (
          <select
            value={selectedRoute?.route_id ?? ""}
            onChange={e => {
              setSelectedRouteId(e.target.value);
              setForecastHourIndex(0);
            }}
            style={{
              padding: "11px 14px",
              border: "1px solid #dce3e9",
              borderRadius: 9,
              background: isDark ? "#0e1929" : "#fff",
              color: isDark ? "#e5edf7" : "#263445",
              minWidth: 170,
            }}
          >
            {routes.map((route, index) => (
              <option key={route.route_id} value={route.route_id}>
                Route {index + 1}
                {route.is_recommended ? " · Recommended" : ""}
              </option>
            ))}
          </select>
        )}
      </div>

      {!selectedRoute ? (
        <div className="panel placeholder-panel">
          <CloudRain size={36} />
          <h2>No weather data yet</h2>
          <p className="muted">
            Generate a journey in Route Planner to view actual weather
            conditions at route checkpoints.
          </p>
        </div>
      ) : (
        <>
          <div
            className="panel"
            style={{ padding: 18, marginBottom: 20 }}
          >
            <div style={{
              display: "flex",
              flexWrap: "wrap",
              justifyContent: "space-between",
              gap: 12,
            }}>
              <div>
                <p className="eyebrow">SELECTED JOURNEY</p>

                <h3 style={{ margin: "5px 0" }}>
                  {trip?.origin || "Origin"} → {trip?.destination || "Destination"}
                </h3>

                <p className="muted small">
                  Route {selectedRoute.recommendation_rank || selectedRoute.route_id}
                  {" · "}
                  {formatDistance(selectedRoute.distance_meters)}
                  {" · "}
                  {formatDuration(selectedRoute.duration)}
                </p>
              </div>

              <RiskPill risk={getRisk(selectedRoute)} />
            </div>
          </div>

          {/* 48-HOUR FORECAST SLIDER */}

          <div
            className="panel"
            style={{ padding: 20, marginBottom: 22 }}
          >
            <div className="panel-heading">
              <div>
                <h3>48-hour weather forecast</h3>
                <p className="muted small">
                  Move the slider to inspect forecast conditions at every
                  checkpoint along the selected route.
                </p>
              </div>

              <span className="live-label">
                <span /> Open-Meteo
              </span>
            </div>

            {forecastHours.length > 0 ? (
              <>
                <div style={{
                  display: "flex",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: 10,
                  marginTop: 20,
                }}>
                  <strong>Selected forecast time</strong>

                  <strong style={{ color: "#16a36a" }}>
                    {selectedTimeLabel}
                  </strong>
                </div>

                <div style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: 12,
                  marginTop: 16,
                  padding: "12px 14px",
                  border: "1px solid #e7ebef",
                  borderRadius: 10,
                  background: isDark ? "#1b2a40" : "#f8fafb",
                  color: isDark ? "#e5edf7" : "#1c2b39",
                }}>
                  <div>
                    <strong style={{ display: "block", fontSize: 13, color: isDark ? "#e5edf7" : "#1c2b39" }}>
                      Risk display mode
                    </strong>
                    <span className="muted small">
                      {demoRiskMode
                        ? "Demo simulation · weather values remain live"
                        : "Live mode · risk uses actual forecast data"}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDemoRiskMode(value => !value)}
                    style={{
                      border: 0,
                      borderRadius: 8,
                      padding: "9px 13px",
                      background: demoRiskMode ? "#263445" : "#16845b",
                      color: "#fff",
                      fontWeight: 700,
                      cursor: "pointer",
                    }}
                  >
                    {demoRiskMode ? "Switch to Live Weather" : "Enable Demo Risk"}
                  </button>
                </div>

                {demoRiskMode && (
                  <p style={{
                    margin: "10px 0 0",
                    color: "#9a5b12",
                    fontSize: 12,
                    fontWeight: 600,
                  }}>
                    DEMO ONLY: Risk levels are simulated for UI demonstration.
                    Do not use this mode for dispatch or safety decisions.
                  </p>
                )}

                <input
                  type="range"
                  min="0"
                  max={maxForecastIndex}
                  step="1"
                  value={safeHourIndex}
                  onChange={e =>
                    setForecastHourIndex(Number(e.target.value))
                  }
                  style={{
                    width: "100%",
                    margin: "20px 0 8px",
                    accentColor: "#16a36a",
                    cursor: "pointer",
                  }}
                />

                <div style={{
                  display: "flex",
                  justifyContent: "space-between",
                  color: "#7b8794",
                  fontSize: 12,
                }}>
                  <span>
                    {formatTime(forecastHours[0]?.forecast_time)}
                  </span>

                  <span>
                    {forecastHours.length} hourly records available
                  </span>

                  <span>
                    {formatTime(
                      forecastHours[maxForecastIndex]?.forecast_time
                    )}
                  </span>
                </div>

                <div style={{
                  display: "flex",
                  gap: 8,
                  flexWrap: "wrap",
                  marginTop: 18,
                }}>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => setForecastHourIndex(0)}
                  >
                    Forecast start
                  </button>

                  <button
                    type="button"
                    className="text-button"
                    onClick={() =>
                      setForecastHourIndex(
                        Math.min(12, maxForecastIndex)
                      )
                    }
                  >
                    +12 hours
                  </button>

                  <button
                    type="button"
                    className="text-button"
                    onClick={() =>
                      setForecastHourIndex(
                        Math.min(24, maxForecastIndex)
                      )
                    }
                  >
                    +24 hours
                  </button>

                  <button
                    type="button"
                    className="text-button"
                    onClick={() =>
                      setForecastHourIndex(maxForecastIndex)
                    }
                  >
                    Forecast end
                  </button>
                </div>

                {/* HOURLY FORECAST SUMMARY CARDS */}

                <div style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))",
                  gap: 12,
                  marginTop: 22,
                }}>
                  <div style={{ ...cardStyle, padding: 13 }}>
                    <p style={labelStyle}>Checkpoints with forecast</p>

                    <div style={valueStyle}>
                      {forecastAvailable.length}/{checkpoints.length}
                    </div>
                  </div>

                  <div style={{ ...cardStyle, padding: 13 }}>
                    <p style={labelStyle}>Average wind</p>

                    <div style={valueStyle}>
                      {averageForecastWind}
                    </div>

                    <p className="muted small">mph</p>
                  </div>

                  <div style={{ ...cardStyle, padding: 13 }}>
                    <p style={labelStyle}>Average rain</p>

                    <div style={valueStyle}>
                      {averageForecastRain}
                    </div>

                    <p className="muted small">inches</p>
                  </div>

                  <div style={{ ...cardStyle, padding: 13 }}>
                    <p style={labelStyle}>Highest checkpoint risk</p>

                    <div style={{
                      ...valueStyle,
                      fontSize: 18,
                      color:
                        RISK_COLORS[highestForecastRisk] ||
                        RISK_COLORS.UNKNOWN,
                    }}>
                      {highestForecastRisk.replaceAll("_", " ")}
                    </div>
                  </div>
                </div>

                {demoRiskMode && (
                  <div style={{
                    display: "flex",
                    flexWrap: "wrap",
                    gap: 8,
                    marginTop: 14,
                  }}>
                    {DEMO_RISK_SEQUENCE.map(risk => (
                      <span key={risk} style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        border: "1px solid #e7ebef",
                        borderRadius: 20,
                        padding: "6px 10px",
                        fontSize: 11,
                        fontWeight: 700,
                        color: RISK_COLORS[risk],
                        background: "#fff",
                      }}>
                        <i style={{
                          width: 8,
                          height: 8,
                          borderRadius: "50%",
                          background: RISK_COLORS[risk],
                        }} />
                        {risk.replaceAll("_", " ")}: {forecastRiskCounts[risk]}
                      </span>
                    ))}
                  </div>
                )}

                {/* DYNAMIC GOOGLE MAP */}

                <div style={{ marginTop: 20 }}>
                  <div
                    className="panel-heading"
                    style={{ marginBottom: 10 }}
                  >
                    <div>
                      <h3>Route weather risk map</h3>

                      <p className="muted small">
                        {demoRiskMode
                          ? "Demo risk pattern is shown for visual testing; weather readings remain live."
                          : "Checkpoint marker colours update with the selected forecast hour."}
                      </p>
                    </div>
                  </div>

                  <LiveRouteMap
                    routes={[selectedRoute]}
                    trip={trip}
                    forecastTime={selectedForecastTime}
                    demoRiskMode={demoRiskMode}
                  />
                </div>

                {/* SELECTED-HOUR CHECKPOINT TABLE */}

                <div style={{ overflowX: "auto", marginTop: 18 }}>
                  <table style={{
                    width: "100%",
                    borderCollapse: "collapse",
                    textAlign: "left",
                    fontSize: 13,
                    minWidth: 650,
                  }}>
                    <thead>
                      <tr>
                        {[
                          "Checkpoint",
                          "Distance",
                          "Wind",
                          "Gust",
                          "Rain",
                          "Snow",
                          "Selected-hour risk",
                        ].map(label => (
                          <th
                            key={label}
                            style={{
                              padding: 10,
                              background: "#f7f9fa",
                              borderBottom: "1px solid #e6ebef",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {label}
                          </th>
                        ))}
                      </tr>
                    </thead>

                    <tbody>
                      {selectedWeather.map(({ point, forecast, risk }, index) => {

                        return (
                          <tr key={point.checkpoint_number || index}>
                            <td style={{
                              padding: 10,
                              borderBottom: "1px solid #eef1f3",
                            }}>
                              #{point.checkpoint_number || index + 1}
                              {point.is_destination ? " · Destination" : ""}
                            </td>

                            <td style={{
                              padding: 10,
                              borderBottom: "1px solid #eef1f3",
                            }}>
                              {point.distance_miles ?? "—"} mi
                            </td>

                            <td style={{
                              padding: 10,
                              borderBottom: "1px solid #eef1f3",
                            }}>
                              {forecast?.wind_speed ?? "—"} mph
                            </td>

                            <td style={{
                              padding: 10,
                              borderBottom: "1px solid #eef1f3",
                            }}>
                              {forecast?.wind_gust ?? "—"} mph
                            </td>

                            <td style={{
                              padding: 10,
                              borderBottom: "1px solid #eef1f3",
                            }}>
                              {forecast?.rain_inches_per_hour ?? "—"}
                            </td>

                            <td style={{
                              padding: 10,
                              borderBottom: "1px solid #eef1f3",
                            }}>
                              {forecast?.snow_inches_per_hour ?? "—"}
                            </td>

                            <td style={{
                              padding: 10,
                              borderBottom: "1px solid #eef1f3",
                            }}>
                              <RiskPill risk={risk} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <p className="muted small" style={{ marginTop: 12 }}>
                  The selected forecast hour is matched to each checkpoint's
                  closest available hourly observation. Missing observations
                  are shown as unavailable rather than guessed.
                </p>
              </>
            ) : (
              <p className="muted" style={{ marginTop: 14 }}>
                No hourly forecast series found. Generate routes again after
                updating the backend to return weather_forecast for each
                checkpoint.
              </p>
            )}
          </div>

          {/* ORIGINAL ARRIVAL-TIME RISK DISTRIBUTION */}

          <div
            className="panel"
            style={{ padding: 20, marginBottom: 22 }}
          >
            <div className="panel-heading">
              <div>
                <h3>Weather risk distribution</h3>

                <p className="muted small">
                  Arrival-time risk across the route checkpoints
                </p>
              </div>
            </div>

            <div style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(105px, 1fr))",
              gap: 12,
              marginTop: 18,
            }}>
              {Object.entries(riskCounts).map(([risk, count]) => (
                <div
                  key={risk}
                  style={{
                    background: "#f7f9fa",
                    borderRadius: 10,
                    padding: 13,
                    borderTop: `3px solid ${RISK_COLORS[risk]}`,
                  }}
                >
                  <div style={{
                    color: RISK_COLORS[risk],
                    fontWeight: 700,
                    fontSize: 21,
                  }}>
                    {count}
                  </div>

                  <div style={{
                    fontSize: 11,
                    color: "#667382",
                    marginTop: 4,
                  }}>
                    {risk.replaceAll("_", " ")}
                  </div>
                </div>
              ))}
            </div>

            {unavailable > 0 && (
              <p className="muted small" style={{ marginTop: 14 }}>
                {unavailable} checkpoints have unavailable arrival-time
                weather data.
              </p>
            )}
          </div>

          {/* ORIGINAL ARRIVAL-TIME CHECKPOINT TIMELINE */}

          <div
            className="panel"
            style={{ padding: 20, marginBottom: 22 }}
          >
            <div className="panel-heading">
              <div>
                <h3>Checkpoint weather timeline</h3>

                <p className="muted small">
                  Original arrival-time forecast conditions at each checkpoint.
                </p>
              </div>
            </div>

            <div style={{ overflowX: "auto", marginTop: 15 }}>
              <table style={{
                width: "100%",
                borderCollapse: "collapse",
                textAlign: "left",
                fontSize: 13,
                minWidth: 760,
              }}>
                <thead>
                  <tr>
                    {[
                      "Checkpoint",
                      "Distance",
                      "Arrival time",
                      "Forecast time",
                      "Wind",
                      "Wind gust",
                      "Rain",
                      "Snow",
                      "Risk",
                    ].map(label => (
                      <th
                        key={label}
                        style={{
                          padding: 11,
                          background: "#f7f9fa",
                          borderBottom: "1px solid #e6ebef",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>

                <tbody>
                  {checkpoints.map((point, index) => {
                    const weather = point.weather || {};
                    const risk = point.risk?.overall_risk || "UNKNOWN";

                    return (
                      <tr key={point.checkpoint_number || index}>
                        <td style={{
                          padding: 11,
                          borderBottom: "1px solid #eef1f3",
                        }}>
                          #{point.checkpoint_number || index + 1}
                          {point.is_destination ? " · Destination" : ""}
                        </td>

                        <td style={{
                          padding: 11,
                          borderBottom: "1px solid #eef1f3",
                        }}>
                          {point.distance_miles ?? "—"} mi
                        </td>

                        <td style={{
                          padding: 11,
                          borderBottom: "1px solid #eef1f3",
                          whiteSpace: "nowrap",
                        }}>
                          {formatTime(point.estimated_arrival)}
                        </td>

                        <td style={{
                          padding: 11,
                          borderBottom: "1px solid #eef1f3",
                          whiteSpace: "nowrap",
                        }}>
                          {formatTime(weather.forecast_time)}
                        </td>

                        <td style={{
                          padding: 11,
                          borderBottom: "1px solid #eef1f3",
                        }}>
                          {weather.wind_speed ?? "—"} mph
                        </td>

                        <td style={{
                          padding: 11,
                          borderBottom: "1px solid #eef1f3",
                        }}>
                          {weather.wind_gust ?? "—"} mph
                        </td>

                        <td style={{
                          padding: 11,
                          borderBottom: "1px solid #eef1f3",
                        }}>
                          {weather.rain_inches_per_hour ?? "—"}
                        </td>

                        <td style={{
                          padding: 11,
                          borderBottom: "1px solid #eef1f3",
                        }}>
                          {weather.snow_inches_per_hour ?? "—"}
                        </td>

                        <td style={{
                          padding: 11,
                          borderBottom: "1px solid #eef1f3",
                        }}>
                          <RiskPill risk={risk} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* WEATHER DATA COVERAGE */}

          <div className="panel" style={{ padding: 20 }}>
            <div className="panel-heading">
              <div>
                <h3>Weather data coverage</h3>

                <p className="muted small">
                  Actual arrival-time data returned by the Open-Meteo integration.
                </p>
              </div>

              <CheckCircle2 color="#16a36a" size={22} />
            </div>

            <div style={{
              height: 10,
              background: "#edf1f3",
              borderRadius: 20,
              overflow: "hidden",
              margin: "18px 0 10px",
            }}>
              <div style={{
                height: "100%",
                width: checkpoints.length
                  ? `${(available.length / checkpoints.length) * 100}%`
                  : "0%",
                background: "#16a36a",
                borderRadius: 20,
              }} />
            </div>

            <p className="muted small">
              {available.length} of {checkpoints.length} checkpoints have
              arrival-time weather data available.
            </p>

            <p className="muted small" style={{ marginTop: 12 }}>
              Rain and snowfall values are hourly forecast accumulations
              converted to inches. They should not be interpreted as
              instantaneous precipitation intensity.
            </p>
          </div>
        </>
      )}
    </>
  );
}

// --------------------------------------------------
// TRUCK PROFILE
// --------------------------------------------------

const DEFAULT_TRUCK_PROFILE = {
  name: "My Truck",
  truckType: "Heavy-duty truck",
  registration: "",
  loadWeight: "35000",
  maxLoad: "45000",
  height: "13.5",
  width: "8.5",
  length: "40",
  fuelCapacity: "150",
  mileageKmPerLitre: "4",
  fuelPricePerLitre: "95",
  notes: "",
};

function TruckProfile({ profile, setProfile }) {
  const [saveMessage, setSaveMessage] = useState("Your profile is stored on this device.");
  const [savedAt, setSavedAt] = useState(null);
  const [savedProfile, setSavedProfile] = useState(() => {
    try {
      const stored = localStorage.getItem("routewise_truck_profile");
      return stored ? { ...DEFAULT_TRUCK_PROFILE, ...JSON.parse(stored) } : null;
    } catch {
      return null;
    }
  });

  const update = (field, value) => {
    setProfile(current => ({ ...current, [field]: value }));
    setSaveMessage("You have unsaved changes.");
  };

  const weightValid =
    Number(profile.loadWeight) > 0 &&
    Number(profile.maxLoad) > 0 &&
    Number(profile.loadWeight) <= Number(profile.maxLoad);

  const fieldStyle = {
    display: "grid",
    gap: 7,
    color: "#344256",
    fontSize: 13,
    fontWeight: 600,
    minWidth: 0,
  };

  const inputStyle = {
    width: "100%",
    boxSizing: "border-box",
    minHeight: 44,
    padding: "11px 13px",
    border: "1px solid #dce4eb",
    borderRadius: 9,
    background: "#fff",
    color: "#1c2b39",
    fontSize: 14,
    outline: "none",
    fontFamily: "inherit",
  };

  const sectionStyle = {
    border: "1px solid #e7edf1",
    borderRadius: 12,
    padding: 18,
    background: "#fff",
    minWidth: 0,
  };

  const gridStyle = {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 230px), 1fr))",
    gap: 16,
    marginTop: 18,
  };

  const textField = (label, field, placeholder = "", type = "text") => (
    <label key={field} style={fieldStyle}>
      <span>{label}</span>
      <input
        type={type}
        value={profile[field] ?? ""}
        onChange={e => update(field, e.target.value)}
        placeholder={placeholder}
        min={type === "number" ? "0" : undefined}
        step={type === "number" ? "any" : undefined}
        style={inputStyle}
      />
    </label>
  );

  const handleSave = () => {
    if (!weightValid) {
      setSaveMessage("Please correct the load and payload values before saving.");
      return;
    }

    try {
      const serializedProfile = JSON.stringify(profile);
      localStorage.setItem("routewise_truck_profile", serializedProfile);
      const verified = localStorage.getItem("routewise_truck_profile");
      if (verified !== serializedProfile) {
        throw new Error("Saved profile could not be verified.");
      }
      setSavedProfile({ ...profile });
      const time = new Date().toLocaleString("en-IN", {
        day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit",
      });
      setSavedAt(time);
      setSaveMessage("Profile saved and verified on this device.");
    } catch (error) {
      console.error("Unable to save truck profile:", error);
      setSaveMessage("Browser storage is unavailable. Your changes remain active until refresh.");
    }
  };

  const handleReset = () => {
    setProfile({ ...DEFAULT_TRUCK_PROFILE });
    setSaveMessage("Default truck profile restored. Click Save Profile to confirm.");
  };

  return (
    <div style={{ display: "grid", gap: 20 }}>
      <div className="welcome-row">
        <div>
          <p className="eyebrow">FLEET CONFIGURATION</p>
          <h1>Truck Profile</h1>
          <p className="muted">
            Manage vehicle specifications and cargo details used for weather-aware route planning.
          </p>
        </div>
        <div style={{
          width: 54, height: 54, borderRadius: 15, display: "grid",
          placeItems: "center", background: "#eaf7f1", color: "#16845b",
        }}>
          <Truck size={27} />
        </div>
      </div>

      <div className="stats-grid">
        <Stat icon={Truck} label="Vehicle type" value={profile.truckType || "Not selected"} note={profile.name || "Unnamed vehicle"} />
        <Stat icon={Activity} label="Current load" value={`${Number(profile.loadWeight || 0).toLocaleString("en-IN")} lbs`} note={weightValid ? "Within configured payload capacity" : "Review load capacity"} />
        <Stat icon={Fuel} label="Fuel capacity" value={`${profile.fuelCapacity || "—"} gal`} note="Configured tank capacity" />
        <Stat icon={Route} label="Vehicle dimensions" value={`${profile.length || "—"} × ${profile.width || "—"} × ${profile.height || "—"} ft`} note="Length × width × height" />
      </div>

      <div className="panel" style={{ padding: 22 }}>
        <div className="panel-heading" style={{ marginBottom: 18 }}>
          <div>
            <h3 style={{ margin: 0 }}>Vehicle configuration</h3>
            <p className="muted small" style={{ marginTop: 5 }}>
              Enter the details of the truck assigned to this journey.
            </p>
          </div>
          <span className="live-label"><span /> Fleet profile</span>
        </div>

        <div style={sectionStyle}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 4 }}>
            <span style={{ width: 34, height: 34, borderRadius: 9, background: "#eaf7f1", color: "#16845b", display: "grid", placeItems: "center" }}>
              <Truck size={18} />
            </span>
            <div>
              <h4 style={{ margin: 0, color: "#1c2b39", fontSize: 15 }}>Vehicle details</h4>
              <p className="muted small" style={{ margin: "3px 0 0" }}>Identification and truck category</p>
            </div>
          </div>

          <div style={gridStyle}>
            {textField("Truck / fleet name", "name", "e.g. My Truck")}
            <label style={fieldStyle}>
              <span>Truck type</span>
              <select
                value={profile.truckType}
                onChange={e => update("truckType", e.target.value)}
                style={inputStyle}
              >
                <option>Heavy-duty truck</option>
                <option>Light commercial vehicle</option>
                <option>Medium-duty truck</option>
                <option>Tractor-trailer</option>
                <option>Flatbed truck</option>
                <option>Refrigerated truck</option>
                <option>Tanker</option>
                <option>Box truck</option>
              </select>
            </label>
            {textField("Vehicle registration (optional)", "registration", "e.g. TN 00 AB 1234")}
          </div>
        </div>

        <div style={{ ...sectionStyle, marginTop: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 4 }}>
            <span style={{ width: 34, height: 34, borderRadius: 9, background: "#fff5e8", color: "#c47a1d", display: "grid", placeItems: "center" }}>
              <Activity size={18} />
            </span>
            <div>
              <h4 style={{ margin: 0, color: "#1c2b39", fontSize: 15 }}>Load capacity</h4>
              <p className="muted small" style={{ margin: "3px 0 0" }}>Cargo weight used by the weather-risk engine</p>
            </div>
          </div>

          <div style={gridStyle}>
            {textField("Current load weight (lbs)", "loadWeight", "35000", "number")}
            {textField("Maximum payload capacity (lbs)", "maxLoad", "45000", "number")}
            {textField("Fuel tank capacity (US gallons)", "fuelCapacity", "150", "number")}
          </div>

          {!weightValid && (
            <p className="error-message" style={{ margin: "14px 0 0" }}>
              Current load must be greater than zero and cannot exceed the maximum payload capacity.
            </p>
          )}
        </div>

        <div style={{ ...sectionStyle, marginTop: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 4 }}>
            <span style={{ width: 34, height: 34, borderRadius: 9, background: "#eaf7f1", color: "#16845b", display: "grid", placeItems: "center" }}>
              <Fuel size={18} />
            </span>
            <div>
              <h4 style={{ margin: 0, color: "#1c2b39", fontSize: 15 }}>Fuel economy & price</h4>
              <p className="muted small" style={{ margin: "3px 0 0" }}>Used to estimate trip fuel expenses</p>
            </div>
          </div>
          <div style={gridStyle}>
            {textField("Truck mileage (km/litre)", "mileageKmPerLitre", "4", "number")}
            {textField("Diesel price (₹/litre)", "fuelPricePerLitre", "95", "number")}
          </div>
        </div>

        <div style={{ ...sectionStyle, marginTop: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 4 }}>
            <span style={{ width: 34, height: 34, borderRadius: 9, background: "#eef3ff", color: "#4774c7", display: "grid", placeItems: "center" }}>
              <Route size={18} />
            </span>
            <div>
              <h4 style={{ margin: 0, color: "#1c2b39", fontSize: 15 }}>Vehicle dimensions</h4>
              <p className="muted small" style={{ margin: "3px 0 0" }}>Physical dimensions for fleet reference</p>
            </div>
          </div>

          <div style={gridStyle}>
            {textField("Vehicle length (ft)", "length", "40", "number")}
            {textField("Vehicle width (ft)", "width", "8.5", "number")}
            {textField("Vehicle height (ft)", "height", "13.5", "number")}
          </div>
        </div>

        <div style={{ ...sectionStyle, marginTop: 16 }}>
          <label style={fieldStyle}>
            <span>Driver / vehicle notes</span>
            <textarea
              value={profile.notes}
              onChange={e => update("notes", e.target.value)}
              rows={4}
              placeholder="Add special handling requirements, vehicle notes or dispatch instructions..."
              style={{ ...inputStyle, minHeight: 105, resize: "vertical" }}
            />
          </label>
        </div>

        <div style={{
          display: "flex", justifyContent: "space-between", alignItems: "center",
          flexWrap: "wrap", gap: 12, marginTop: 18, paddingTop: 16,
          borderTop: "1px solid #edf1f4",
        }}>
          <span className={weightValid ? "success-message" : "error-message"} style={{ fontSize: 12 }}>
            {weightValid ? <CheckCircle2 size={15} style={{ verticalAlign: "middle", marginRight: 6 }} /> : <AlertTriangle size={15} style={{ verticalAlign: "middle", marginRight: 6 }} />}
            {saveMessage}{savedAt ? ` · ${savedAt}` : ""}
          </span>
          <div style={{ display: "flex", gap: 10 }}>
            <button type="button" className="text-button" onClick={handleReset}>
              Reset
            </button>
            <button
              type="button"
              className="primary-button"
              onClick={handleSave}
              disabled={!weightValid}
            >
              <CheckCircle2 size={16} /> Save Profile
            </button>
          </div>
        </div>
      </div>

      <div className="panel" style={{ padding: 22 }}>
        <div className="panel-heading">
          <div>
            <h3 style={{ margin: 0 }}>Saved truck profile</h3>
            <p className="muted small" style={{ marginTop: 5 }}>
              This is the record stored in this browser. It remains available after refreshing the page.
            </p>
          </div>
          <span className="live-label"><span /> Local storage</span>
        </div>
        {savedProfile ? (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12, marginTop: 16 }}>
            {[
              ["Truck name", savedProfile.name || "—"],
              ["Truck type", savedProfile.truckType || "—"],
              ["Registration", savedProfile.registration || "Not provided"],
              ["Current load", `${Number(savedProfile.loadWeight || 0).toLocaleString("en-IN")} lbs`],
              ["Maximum payload", `${Number(savedProfile.maxLoad || 0).toLocaleString("en-IN")} lbs`],
              ["Fuel capacity", `${savedProfile.fuelCapacity || "—"} US gal`],
              ["Mileage", `${savedProfile.mileageKmPerLitre || "—"} km/l`],
              ["Diesel price", `₹${savedProfile.fuelPricePerLitre || "—"}/litre`],
              ["Dimensions", `${savedProfile.length || "—"} × ${savedProfile.width || "—"} × ${savedProfile.height || "—"} ft`],
            ].map(([label, value]) => (
              <div key={label} style={{ background: "#f7f9fa", borderRadius: 10, padding: 13 }}>
                <p className="muted small" style={{ margin: "0 0 6px" }}>{label}</p>
                <strong style={{ color: "#1c2b39", fontSize: 14 }}>{value}</strong>
              </div>
            ))}
          </div>
        ) : (
          <p className="muted small" style={{ marginTop: 14 }}>No saved profile found yet. Complete the form and click Save Profile.</p>
        )}
        {savedProfile?.notes && <p className="muted small" style={{ marginTop: 12 }}>Notes: {savedProfile.notes}</p>}
        {savedAt && <p className="muted small" style={{ marginTop: 10 }}>Last saved during this session: {savedAt}</p>}
      </div>

      <div className="panel" style={{ padding: 18 }}>
        <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
          <ShieldCheck size={19} color="#16845b" />
          <div>
            <strong style={{ color: "#1c2b39", fontSize: 13 }}>Profile and route planning</strong>
            <p className="muted small" style={{ margin: "5px 0 0" }}>
              Your saved load weight is automatically applied in Route Planner and used by the backend weather-risk assessment. Vehicle dimensions are stored for reference; this prototype does not yet validate routes against truck-specific height, width or weight restrictions.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

// --------------------------------------------------
// ROAD ALERTS
// --------------------------------------------------

function RoadAlerts({ routes, trip }) {
  const [filter, setFilter] = useState("ALL");
  const selectedRoute =
    routes.find(route => route.is_recommended) || routes[0] || null;

  const alerts = useMemo(() => {
    if (!selectedRoute) return [];

    return (selectedRoute.checkpoints || [])
      .map((point, index) => {
        const risk = point.risk?.overall_risk || "UNKNOWN";
        const weather = point.weather || {};
        const reasons = [];

        if (["MODERATE", "HIGH", "SEVERE", "NO_TRAVEL"].includes(risk)) {
          reasons.push(`Overall weather risk is ${risk.replaceAll("_", " ")}`);
        }
        if (Number(weather.wind_speed) >= 35) {
          reasons.push(`Strong wind: ${weather.wind_speed} mph`);
        }
        if (Number(weather.rain_inches_per_hour) >= 0.25) {
          reasons.push(`Heavy rainfall: ${weather.rain_inches_per_hour} in/hr`);
        }
        if (Number(weather.snow_inches_per_hour) >= 1) {
          reasons.push(`Snowfall: ${weather.snow_inches_per_hour} in/hr`);
        }

        if (!reasons.length) return null;

        return {
          id: `${point.checkpoint_number || index}-${risk}`,
          checkpoint: point.checkpoint_number || index + 1,
          distance: point.distance_miles,
          eta: point.estimated_arrival,
          risk,
          reasons,
          latitude: point.latitude,
          longitude: point.longitude,
        };
      })
      .filter(Boolean)
      .sort((a, b) => {
        const priority = { NO_TRAVEL: 5, SEVERE: 4, HIGH: 3, MODERATE: 2, LOW: 1, UNKNOWN: 0 };
        return priority[b.risk] - priority[a.risk];
      });
  }, [selectedRoute]);

  const counts = {
    ALL: alerts.length,
    HIGH: alerts.filter(a => ["HIGH", "SEVERE", "NO_TRAVEL"].includes(a.risk)).length,
    MODERATE: alerts.filter(a => a.risk === "MODERATE").length,
  };

  const visibleAlerts = alerts.filter(alert =>
    filter === "ALL" ||
    (filter === "HIGH" && ["HIGH", "SEVERE", "NO_TRAVEL"].includes(alert.risk)) ||
    (filter === "MODERATE" && alert.risk === "MODERATE")
  );

  return (
    <>
      <div className="welcome-row">
        <div>
          <p className="eyebrow">ROUTE MONITORING</p>
          <h1>Road Alerts</h1>
          <p className="muted">
            Weather-related warnings generated from the selected route's checkpoint forecasts.
          </p>
        </div>
        {selectedRoute && <RiskPill risk={getRisk(selectedRoute)} />}
      </div>

      {!selectedRoute ? (
        <div className="panel placeholder-panel">
          <AlertTriangle size={34} />
          <h2>No route to monitor</h2>
          <p className="muted">Generate a route first to see checkpoint weather alerts.</p>
        </div>
      ) : (
        <>
          <div className="stats-grid">
            <Stat icon={AlertTriangle} label="Total alerts" value={alerts.length} note="Weather-derived checkpoint warnings" />
            <Stat icon={AlertTriangle} label="High priority" value={counts.HIGH} note="High, severe or no-travel risk" />
            <Stat icon={CloudRain} label="Moderate" value={counts.MODERATE} note="Conditions to monitor" />
            <Stat icon={Route} label="Monitored route" value={`#${selectedRoute.recommendation_rank || 1}`} note={`${trip?.origin || "Origin"} → ${trip?.destination || "Destination"}`} />
          </div>

          <div className="panel" style={{ padding: 20, marginTop: 20 }}>
            <div className="panel-heading">
              <div>
                <h3>Checkpoint alerts</h3>
                <p className="muted small">Sorted by severity, with estimated arrival times.</p>
              </div>
              <select value={filter} onChange={e => setFilter(e.target.value)} style={{ padding: 9, border: "1px solid #dce3e9", borderRadius: 8 }}>
                <option value="ALL">All alerts ({counts.ALL})</option>
                <option value="HIGH">High priority ({counts.HIGH})</option>
                <option value="MODERATE">Moderate ({counts.MODERATE})</option>
              </select>
            </div>

            {visibleAlerts.length ? (
              <div style={{ display: "grid", gap: 12, marginTop: 16 }}>
                {visibleAlerts.map(alert => (
                  <div key={alert.id} style={{ border: "1px solid #e7ebef", borderLeft: `4px solid ${RISK_COLORS[alert.risk] || RISK_COLORS.UNKNOWN}`, borderRadius: 10, padding: 15 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
                      <strong>Checkpoint {alert.checkpoint} · {alert.distance ?? "—"} miles</strong>
                      <RiskPill risk={alert.risk} />
                    </div>
                    <ul style={{ margin: "10px 0", paddingLeft: 20, color: "#526171", fontSize: 13 }}>
                      {alert.reasons.map(reason => <li key={reason}>{reason}</li>)}
                    </ul>
                    <span className="muted small">Estimated arrival: {formatTime(alert.eta)}</span>
                    {Number.isFinite(alert.latitude) && Number.isFinite(alert.longitude) && (
                      <a href={`https://www.google.com/maps/search/?api=1&query=${alert.latitude},${alert.longitude}`} target="_blank" rel="noreferrer" style={{ marginLeft: 14, fontSize: 12 }}>View location</a>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div style={{ textAlign: "center", padding: "35px 10px" }}>
                <CheckCircle2 color="#16a36a" size={32} />
                <h3>No matching weather alerts</h3>
                <p className="muted small">No checkpoints currently meet the selected alert severity.</p>
              </div>
            )}
          </div>
          <p className="muted small" style={{ marginTop: 12 }}>
            Scope: these are weather-risk alerts derived from Open-Meteo checkpoint data. Live accident, road-closure and construction feeds are not connected in this prototype.
          </p>
        </>
      )}
    </>
  );
}

// --------------------------------------------------
// FUEL STOPS
// --------------------------------------------------

function FuelStops({ routes, trip }) {
  const selectedRoute =
    routes.find(route => route.is_recommended) || routes[0] || null;
  const [stations, setStations] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [searched, setSearched] = useState(false);

  async function findFuelStops() {
    if (!selectedRoute?.encoded_polyline) return;
    setLoading(true);
    setError("");
    setStations([]);
    setSearched(false);

    try {
      const path = decodePolyline(selectedRoute.encoded_polyline);
      if (!path.length) throw new Error("Route geometry is unavailable.");

      const sampleCount = Math.min(8, path.length);
      const samples = Array.from({ length: sampleCount }, (_, i) =>
        path[Math.round(i * (path.length - 1) / Math.max(1, sampleCount - 1))]
      );
      const clauses = samples.map(({ lat, lng }) =>
        `node(around:5000,${lat},${lng})[amenity=fuel];way(around:5000,${lat},${lng})[amenity=fuel];`
      ).join("");
      const query = `[out:json][timeout:25];(${clauses});out center tags;`;

      const response = await fetch("https://overpass-api.de/api/interpreter", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
        body: `data=${encodeURIComponent(query)}`,
      });
      if (!response.ok) throw new Error(`Fuel station search failed (${response.status}). Please try again.`);
      const data = await response.json();

      const unique = new Map();
      (data.elements || []).forEach(item => {
        const lat = item.lat ?? item.center?.lat;
        const lon = item.lon ?? item.center?.lon;
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
        const tags = item.tags || {};
        const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
        if (!unique.has(key)) {
          unique.set(key, {
            id: item.id,
            name: tags.name || tags.brand || tags.operator || "Fuel station",
            brand: tags.brand || "",
            address: [tags["addr:street"], tags["addr:city"]].filter(Boolean).join(", "),
            opening: tags.opening_hours || "",
            fuel: tags.fuel || "",
            lat,
            lon,
          });
        }
      });

      setStations(Array.from(unique.values()).slice(0, 60));
      setSearched(true);
    } catch (err) {
      setError(err.message || "Unable to find fuel stations right now.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <div className="welcome-row">
        <div>
          <p className="eyebrow">JOURNEY SUPPORT</p>
          <h1>Fuel Stops</h1>
          <p className="muted">Find mapped fuel stations within approximately 5 km of your route corridor.</p>
        </div>
        <Fuel size={28} color="#16a36a" />
      </div>

      {!selectedRoute ? (
        <div className="panel placeholder-panel">
          <Fuel size={34} />
          <h2>No route available</h2>
          <p className="muted">Generate a route first to search for fuel stations along it.</p>
        </div>
      ) : (
        <>
          <div className="panel" style={{ padding: 20 }}>
            <div className="panel-heading">
              <div>
                <h3>Fuel station finder</h3>
                <p className="muted small">{trip?.origin || "Origin"} → {trip?.destination || "Destination"}</p>
              </div>
              <span className="live-label"><span /> OpenStreetMap</span>
            </div>
            <p className="muted small">Searches OpenStreetMap fuel-station records near sampled points along the recommended route. Results depend on map data coverage.</p>
            <button className="primary-button" type="button" onClick={findFuelStops} disabled={loading}>
              <Fuel size={17} /> {loading ? "Searching fuel stations..." : "Find fuel stations along route"}
            </button>
            {error && <p className="error-message" style={{ marginTop: 12 }}>{error}</p>}
            {searched && <p className="success-message" style={{ marginTop: 12 }}>{stations.length} fuel stations found in the route corridor.</p>}
          </div>

          {stations.length > 0 && (
            <div className="panel" style={{ padding: 20, marginTop: 18 }}>
              <div className="panel-heading">
                <h3>Available fuel stations</h3>
                <span className="muted small">{stations.length} results</span>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))", gap: 12, marginTop: 14 }}>
                {stations.map(station => (
                  <div key={station.id} style={{ border: "1px solid #e7ebef", borderRadius: 10, padding: 14 }}>
                    <div style={{ display: "flex", gap: 9, alignItems: "center" }}>
                      <Fuel size={19} color="#16a36a" />
                      <strong>{station.name}</strong>
                    </div>
                    {station.address && <p className="muted small" style={{ margin: "8px 0" }}>{station.address}</p>}
                    {station.opening && <p className="muted small">Hours: {station.opening}</p>}
                    {station.brand && <p className="muted small">Brand: {station.brand}</p>}
                    <a href={`https://www.google.com/maps/dir/?api=1&destination=${station.lat},${station.lon}`} target="_blank" rel="noreferrer" style={{ display: "inline-block", marginTop: 8, fontSize: 13 }}>Get directions ↗</a>
                  </div>
                ))}
              </div>
            </div>
          )}
          {searched && stations.length === 0 && !error && (
            <div className="panel" style={{ padding: 20, marginTop: 18 }}>
              <p className="muted">No fuel stations were returned for this route corridor. Try again later or check a different route.</p>
            </div>
          )}
          <p className="muted small" style={{ marginTop: 12 }}>
            Fuel-stop locations are sourced from OpenStreetMap community data. Availability, fuel type, prices and operating status are not independently verified.
          </p>
        </>
      )}
    </>
  );
}

// --------------------------------------------------
// APPLICATION SETTINGS
// --------------------------------------------------

const DEFAULT_APP_SETTINGS = {
  defaultCheckpointInterval: "25",
  showNotifications: true,
  useDemoRiskByDefault: false,
  theme: "light",
};

function AppSettings({ settings, setSettings }) {
  const [status, setStatus] = useState("Settings are saved automatically on this device.");

  const update = (key, value) => {
    setSettings(current => {
      const next = { ...current, [key]: value };
      try {
        localStorage.setItem("routewise_app_settings", JSON.stringify(next));
        setStatus("Change applied and saved on this device.");
      } catch (error) {
        console.error("Unable to persist setting:", error);
        setStatus("Change applied for this session; browser storage could not be accessed.");
      }
      return next;
    });
  };

  const save = () => {
    try {
      const serialized = JSON.stringify(settings);
      localStorage.setItem("routewise_app_settings", serialized);
      if (localStorage.getItem("routewise_app_settings") !== serialized) {
        throw new Error("Settings could not be verified after saving.");
      }
      setStatus(`Settings saved and verified at ${new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}.`);
    } catch (error) {
      console.error("Unable to save application settings:", error);
      setStatus("Could not save settings. Check browser storage permissions.");
    }
  };

  const reset = () => {
    setSettings({ ...DEFAULT_APP_SETTINGS });
    try {
      localStorage.setItem("routewise_app_settings", JSON.stringify(DEFAULT_APP_SETTINGS));
      setStatus("Default settings restored and saved.");
    } catch {
      setStatus("Defaults restored for this session.");
    }
  };

  const settingCard = {
    border: "1px solid #e7edf1",
    borderRadius: 12,
    padding: 18,
    background: settings.theme === "dark" ? "#1b2a40" : "#fff",
    borderColor: settings.theme === "dark" ? "#34465e" : "#e7edf1",
    color: settings.theme === "dark" ? "#e5edf7" : "#263445",
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 18,
    flexWrap: "wrap",
  };

  return (
    <div style={{ display: "grid", gap: 20 }}>
      <div className="welcome-row">
        <div>
          <p className="eyebrow">PREFERENCES</p>
          <h1>Settings</h1>
          <p className="muted">Configure default behaviour for your RouteWise workspace.</p>
        </div>
        <div style={{ width: 54, height: 54, borderRadius: 15, display: "grid", placeItems: "center", background: "#eef3ff", color: "#4774c7" }}>
          <Settings size={26} />
        </div>
      </div>

      <div className="panel" style={{ padding: 22 }}>
        <div className="panel-heading">
          <div>
            <h3>Route planning preferences</h3>
            <p className="muted small">These defaults are applied when you open Route Planner.</p>
          </div>
        </div>

        <div style={{ ...settingCard, marginTop: 16 }}>
          <div>
            <strong>Default weather checkpoint interval</strong>
            <p className="muted small" style={{ margin: "5px 0 0" }}>Choose how frequently route weather is sampled.</p>
          </div>
          <select
            value={settings.defaultCheckpointInterval}
            onChange={e => update("defaultCheckpointInterval", e.target.value)}
            style={{ minHeight: 42, padding: "9px 12px", border: "1px solid #dce4eb", borderRadius: 9, background: settings.theme === "dark" ? "#0e1929" : "#fff", color: settings.theme === "dark" ? "#e5edf7" : "#263445" }}
          >
            <option value="10">Every 10 miles</option>
            <option value="25">Every 25 miles</option>
            <option value="50">Every 50 miles</option>
          </select>
        </div>

        <div style={{ ...settingCard, marginTop: 12 }}>
          <div>
            <strong>Weather notifications</strong>
            <p className="muted small" style={{ margin: "5px 0 0" }}>Show the notification indicator in the workspace header.</p>
          </div>
          <input
            type="checkbox"
            checked={Boolean(settings.showNotifications)}
            onChange={e => update("showNotifications", e.target.checked)}
            style={{ width: 20, height: 20, accentColor: "#16845b" }}
          />
        </div>

        <div style={{ ...settingCard, marginTop: 12 }}>
          <div>
            <strong>Demo risk mode by default</strong>
            <p className="muted small" style={{ margin: "5px 0 0" }}>A presentation-only preference. Live weather remains the recommended default.</p>
          </div>
          <input
            type="checkbox"
            checked={Boolean(settings.useDemoRiskByDefault)}
            onChange={e => update("useDemoRiskByDefault", e.target.checked)}
            style={{ width: 20, height: 20, accentColor: "#16845b" }}
          />
        </div>

        <div style={{ ...settingCard, marginTop: 12 }}>
          <div>
            <strong>Appearance theme</strong>
            <p className="muted small" style={{ margin: "5px 0 0" }}>Switch the entire RouteWise workspace between light and dark mode.</p>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              onClick={() => update("theme", "light")}
              aria-pressed={(settings.theme || "light") === "light"}
              style={{ border: `1px solid ${(settings.theme || "light") === "light" ? "#16845b" : "#dce4eb"}`, borderRadius: 9, padding: "9px 13px", background: (settings.theme || "light") === "light" ? "#eaf7f1" : "#fff", color: "#263445", cursor: "pointer" }}
            >☀ Light</button>
            <button
              type="button"
              onClick={() => update("theme", "dark")}
              aria-pressed={settings.theme === "dark"}
              style={{ border: `1px solid ${settings.theme === "dark" ? "#7aa2f7" : "#dce4eb"}`, borderRadius: 9, padding: "9px 13px", background: settings.theme === "dark" ? "#24344d" : "#fff", color: settings.theme === "dark" ? "#fff" : "#263445", cursor: "pointer" }}
            >☾ Dark</button>
          </div>
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", borderTop: "1px solid #edf1f4", marginTop: 20, paddingTop: 16 }}>
          <span className="muted small">{status}</span>
          <div style={{ display: "flex", gap: 10 }}>
            <button type="button" className="text-button" onClick={reset}>Restore defaults</button>
            <button type="button" className="primary-button" onClick={save}><CheckCircle2 size={16} /> Save Settings</button>
          </div>
        </div>
      </div>

      <div className="panel" style={{ padding: 18 }}>
        <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
          <ShieldCheck size={19} color="#16845b" />
          <div>
            <strong style={{ fontSize: 13 }}>Local preferences</strong>
            <p className="muted small" style={{ margin: "5px 0 0" }}>Settings are stored in this browser only. They are not sent to the RouteWise backend.</p>
          </div>
        </div>
      </div>
    </div>
  );
}

// --------------------------------------------------
// FUEL & TOLL EXPENSE
// --------------------------------------------------

function FuelTollExpense({ routes, trip, truckProfile }) {
  const [selectedRouteId, setSelectedRouteId] = useState("");
  const [tolls, setTolls] = useState([]);
  const [loadingTolls, setLoadingTolls] = useState(false);
  const [tollError, setTollError] = useState("");
  const [searched, setSearched] = useState(false);
  const [estimatedTollRate, setEstimatedTollRate] = useState("150");

  const selectedRoute = routes.find(route => String(route.route_id) === String(selectedRouteId))
    || routes.find(route => route.is_recommended) || routes[0] || null;

  useEffect(() => {
    if (selectedRoute) setSelectedRouteId(String(selectedRoute.route_id));
  }, [routes]);

  const mileage = Number(truckProfile?.mileageKmPerLitre || 0);
  const dieselPrice = Number(truckProfile?.fuelPricePerLitre || 0);
  const tollRate = Math.max(0, Number(estimatedTollRate || 0));
  const distanceKm = selectedRoute?.distance_km
    ?? (Number(selectedRoute?.distance_meters || 0) / 1000);
  const fuelLitres = mileage > 0 ? distanceKm / mileage : 0;
  const fuelCost = fuelLitres * dieselPrice;
  const tollCost = tolls.length * tollRate;
  const totalCost = fuelCost + tollCost;

  async function findTolls() {
    if (!selectedRoute?.encoded_polyline) {
      setTollError("Generate a route first to discover toll plazas.");
      return;
    }

    setLoadingTolls(true);
    setTollError("");
    setTolls([]);
    setSearched(false);

    try {
      const path = decodePolyline(selectedRoute.encoded_polyline);
      if (!path.length) throw new Error("Route geometry is unavailable.");

      // Query toll-related OSM objects near evenly spaced points along the route.
      const sampleCount = Math.min(24, Math.max(8, Math.ceil(path.length / 30)));
      const samples = Array.from({ length: sampleCount }, (_, i) =>
        path[Math.round(i * (path.length - 1) / Math.max(1, sampleCount - 1))]
      );
      const clauses = samples.map(({ lat, lng }) =>
        `node(around:1800,${lat},${lng})[barrier=toll_booth];way(around:1800,${lat},${lng})[barrier=toll_booth];node(around:1800,${lat},${lng})[highway=toll_gantry];way(around:1800,${lat},${lng})[highway=toll_gantry];`
      ).join("");
      const query = `[out:json][timeout:45];(${clauses});out center tags;`;

      const response = await fetch("https://overpass-api.de/api/interpreter", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
        body: `data=${encodeURIComponent(query)}`,
      });
      if (!response.ok) {
        throw new Error(`Toll discovery service returned ${response.status}. Try again in a moment.`);
      }
      const data = await response.json();

      const candidates = (data.elements || []).map(item => {
        const lat = item.lat ?? item.center?.lat;
        const lng = item.lon ?? item.center?.lon;
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

        let nearest = { distance: Infinity, index: 0 };
        path.forEach((point, index) => {
          const dLat = (point.lat - lat) * 111.32;
          const dLng = (point.lng - lng) * 111.32 * Math.cos(lat * Math.PI / 180);
          const distance = Math.sqrt(dLat * dLat + dLng * dLng);
          if (distance < nearest.distance) nearest = { distance, index };
        });
        if (nearest.distance > 1.8) return null;

        const tags = item.tags || {};
        return {
          id: `${item.type}-${item.id}`,
          name: tags.name || tags.operator || tags.ref || "Toll point",
          operator: tags.operator || "",
          reference: tags.ref || "",
          lat,
          lng,
          distanceFromOriginKm: (nearest.index / Math.max(1, path.length - 1)) * distanceKm,
          osmType: tags.barrier || tags.highway || (tags.toll === "yes" ? "Toll road marker" : "Toll point"),
        };
      }).filter(Boolean);

      // De-duplicate overlapping OSM nodes/ways representing the same plaza.
      const unique = [];
      candidates.sort((a, b) => a.distanceFromOriginKm - b.distanceFromOriginKm);
      candidates.forEach(candidate => {
        const duplicate = unique.some(existing => {
          const dLat = (existing.lat - candidate.lat) * 111320;
          const dLng = (existing.lng - candidate.lng) * 111320 * Math.cos(candidate.lat * Math.PI / 180);
          return Math.sqrt(dLat * dLat + dLng * dLng) < 250;
        });
        if (!duplicate) unique.push(candidate);
      });

      setTolls(unique);
      setSearched(true);
    } catch (error) {
      setTollError(error.message || "Unable to discover toll points.");
    } finally {
      setLoadingTolls(false);
    }
  }

  const currency = value => `₹${Math.round(value).toLocaleString("en-IN")}`;

  return (
    <div style={{ display: "grid", gap: 18 }}>
      <div className="welcome-row">
        <div>
          <p className="eyebrow">TRIP COST INTELLIGENCE</p>
          <h1>Fuel & Toll Expense</h1>
          <p className="muted">Estimate fuel consumption and identify mapped toll points along your selected route.</p>
        </div>
        <div style={{ width: 54, height: 54, borderRadius: 15, display: "grid", placeItems: "center", background: "#eaf7f1", color: "#16845b" }}>
          <Fuel size={27} />
        </div>
      </div>

      {!selectedRoute ? (
        <div className="panel placeholder-panel">
          <Route size={34} />
          <h2>Generate routes first</h2>
          <p className="muted">Create route options in Route Planner to calculate fuel and toll expenses.</p>
        </div>
      ) : (
        <>
          <div className="panel" style={{ padding: 20 }}>
            <div className="panel-heading">
              <div>
                <h3 style={{ margin: 0 }}>Trip and vehicle assumptions</h3>
                <p className="muted small" style={{ marginTop: 5 }}>{trip?.origin || "Origin"} → {trip?.destination || "Destination"}</p>
              </div>
              <select
                value={String(selectedRoute.route_id)}
                onChange={e => { setSelectedRouteId(e.target.value); setTolls([]); setSearched(false); }}
                style={{ padding: 10, borderRadius: 9, border: "1px solid #dce4eb", background: "var(--input-bg, #fff)", color: "inherit" }}
              >
                {routes.map((route, index) => (
                  <option key={route.route_id || index} value={String(route.route_id)}>
                    Route {index + 1}{route.is_recommended ? " · Recommended" : ""}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 14, marginTop: 18 }}>
              <div><p className="muted small">Route distance</p><strong>{distanceKm.toFixed(1)} km</strong></div>
              <div><p className="muted small">Truck mileage</p><strong>{mileage > 0 ? `${mileage} km/l` : "Set in Truck Profile"}</strong></div>
              <div><p className="muted small">Diesel price</p><strong>{dieselPrice > 0 ? `₹${dieselPrice}/litre` : "Set in Truck Profile"}</strong></div>
            </div>
            <p className="muted small" style={{ marginTop: 12 }}>
              Update mileage and diesel price in Truck Profile. Fuel estimates assume constant average mileage and do not model traffic, terrain, idling or load-dependent consumption.
            </p>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 14 }}>
            <div className="panel" style={{ padding: 18 }}>
              <Fuel size={21} color="#16a36a"/>
              <p className="muted small">Estimated fuel required</p>
              <h2 style={{ margin: "5px 0" }}>{fuelLitres.toFixed(1)} L</h2>
              <p className="muted small">Fuel expense: {currency(fuelCost)}</p>
            </div>
            <div className="panel" style={{ padding: 18 }}>
              <MapPin size={21} color="#d69a32"/>
              <p className="muted small">Mapped toll points</p>
              <h2 style={{ margin: "5px 0" }}>{searched ? tolls.length : "—"}</h2>
              <p className="muted small">Toll estimate: {searched ? currency(tollCost) : "Discover tolls first"}</p>
            </div>
            <div className="panel" style={{ padding: 18 }}>
              <Activity size={21} color="#3485e8"/>
              <p className="muted small">Estimated trip expense</p>
              <h2 style={{ margin: "5px 0" }}>{currency(fuelCost + (searched ? tollCost : 0))}</h2>
              <p className="muted small">Fuel + estimated tolls</p>
            </div>
          </div>

          <div className="panel" style={{ padding: 20 }}>
            <div className="panel-heading">
              <div>
                <h3 style={{ margin: 0 }}>Toll plaza discovery</h3>
                <p className="muted small" style={{ marginTop: 5 }}>Searches OpenStreetMap toll booths and toll gantries near your route.</p>
              </div>
              <span className="live-label"><span /> OpenStreetMap</span>
            </div>

            <div style={{ display: "flex", alignItems: "end", gap: 14, flexWrap: "wrap", marginTop: 16 }}>
              <label style={{ display: "grid", gap: 6, fontSize: 13, fontWeight: 600 }}>
                Assumed toll charge per plaza (₹)
                <input type="number" min="0" value={estimatedTollRate} onChange={e => setEstimatedTollRate(e.target.value)} style={{ padding: 11, borderRadius: 8, border: "1px solid #dce4eb", width: 220, background: "var(--input-bg, #fff)", color: "inherit" }}/>
              </label>
              <button className="primary-button" type="button" onClick={findTolls} disabled={loadingTolls}>
                <MapPin size={16}/> {loadingTolls ? "Finding toll points..." : "Find tolls along route"}
              </button>
            </div>

            {tollError && <p className="error-message" style={{ marginTop: 12 }}>{tollError}</p>}
            {searched && <p className="success-message" style={{ marginTop: 12 }}>{tolls.length} mapped toll points found along/near this route.</p>}

            {searched && tolls.length > 0 && (
              <div style={{ overflowX: "auto", marginTop: 16 }}>
                <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 600 }}>
                  <thead><tr>
                    {["#", "Toll point", "Operator / reference", "Distance from origin", "Estimated charge"].map(h => (
                      <th key={h} style={{ textAlign: "left", padding: 11, borderBottom: "1px solid #dce4eb", fontSize: 12 }}>{h}</th>
                    ))}
                  </tr></thead>
                  <tbody>
                    {tolls.map((toll, index) => (
                      <tr key={toll.id}>
                        <td style={{ padding: 11, borderBottom: "1px solid #edf1f4" }}>{index + 1}</td>
                        <td style={{ padding: 11, borderBottom: "1px solid #edf1f4" }}>
                          <strong>{toll.name}</strong><div className="muted small">{toll.osmType}</div>
                        </td>
                        <td style={{ padding: 11, borderBottom: "1px solid #edf1f4" }}>{toll.operator || toll.reference || "Not listed"}</td>
                        <td style={{ padding: 11, borderBottom: "1px solid #edf1f4" }}>{toll.distanceFromOriginKm.toFixed(1)} km</td>
                        <td style={{ padding: 11, borderBottom: "1px solid #edf1f4" }}>{currency(tollRate)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {searched && tolls.length === 0 && <p className="muted small" style={{ marginTop: 14 }}>No toll objects were found in the available OpenStreetMap data near this route. This does not guarantee the route is toll-free.</p>}
          </div>

          <div className="panel" style={{ padding: 18 }}>
            <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
              <ShieldCheck size={19} color="#16845b"/>
              <div>
                <strong style={{ fontSize: 13 }}>Estimate limitations</strong>
                <p className="muted small" style={{ margin: "5px 0 0" }}>
                  Toll locations come from OpenStreetMap community mapping and may be incomplete or duplicated. Toll charges use your editable per-plaza assumption, not verified live National Highways Authority of India tariffs. Confirm actual tolls and vehicle-class rates before travel.
                </p>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// --------------------------------------------------
// MAIN APP
// --------------------------------------------------

export default function App() {
  const [page, setPage] = useState("Overview");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [routes, setRoutes] = useState([]);
  const [trip, setTrip] = useState(null);
  const [truckProfile, setTruckProfile] = useState(() => {
    try {
      const saved = localStorage.getItem("routewise_truck_profile");
      return saved ? { ...DEFAULT_TRUCK_PROFILE, ...JSON.parse(saved) } : { ...DEFAULT_TRUCK_PROFILE };
    } catch {
      return { ...DEFAULT_TRUCK_PROFILE };
    }
  });
  const [appSettings, setAppSettings] = useState(() => {
    try {
      const saved = localStorage.getItem("routewise_app_settings");
      return saved ? { ...DEFAULT_APP_SETTINGS, ...JSON.parse(saved) } : { ...DEFAULT_APP_SETTINGS };
    } catch {
      return { ...DEFAULT_APP_SETTINGS };
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem("routewise_truck_profile", JSON.stringify(truckProfile));
    } catch {
      // Keep the in-memory profile usable if browser storage is unavailable.
    }
  }, [truckProfile]);

  useEffect(() => {
    try {
      localStorage.setItem("routewise_app_settings", JSON.stringify(appSettings));
    } catch {
      // Keep the in-memory settings usable if browser storage is unavailable.
    }
  }, [appSettings]);

  return (
    <>
      <style>{`
        .app-shell.theme-dark { background: #0b1220; color: #e5edf7; color-scheme: dark; }
        .app-shell.theme-dark .main-area { background: #0b1220; color: #e5edf7; }
        .app-shell.theme-dark .topbar { background: #111c2d; border-color: #263449; color: #e5edf7; }
        .app-shell.theme-dark .page-content { color: #e5edf7; }
        .app-shell.theme-dark .panel,
        .app-shell.theme-dark .stat-card,
        .app-shell.theme-dark .planner-form,
        .app-shell.theme-dark .planner-map { background: #142033 !important; border-color: #2a3a50 !important; color: #e5edf7 !important; }
        .app-shell.theme-dark .panel [style*="background: rgb(255, 255, 255)"],
        .app-shell.theme-dark .panel [style*="background: #fff"],
        .app-shell.theme-dark .panel [style*="background:#fff"] {
          background: #1b2a40 !important; border-color: #34465e !important; color: #e5edf7 !important;
        }
        .app-shell.theme-dark .panel strong,
        .app-shell.theme-dark .panel h1, .app-shell.theme-dark .panel h2,
        .app-shell.theme-dark .panel h3, .app-shell.theme-dark .panel h4,
        .app-shell.theme-dark .panel label { color: #e5edf7 !important; }
        /* Icon wrappers keep their inline accent colour; do not override their color. */
        .app-shell.theme-dark h1, .app-shell.theme-dark h2, .app-shell.theme-dark h3,
        .app-shell.theme-dark h4, .app-shell.theme-dark strong,
        .app-shell.theme-dark label { color: #e5edf7 !important; }
        .app-shell.theme-dark .muted { color: #a8b7ca !important; }
        .app-shell.theme-dark input:not([type="checkbox"]):not([type="range"]),
        .app-shell.theme-dark select, .app-shell.theme-dark textarea {
          background: #0e1929 !important; color: #e5edf7 !important;
          border-color: #34465e !important;
        }
        .app-shell.theme-dark .search-box { background: #0e1929; border-color: #34465e; color: #e5edf7; }
        .app-shell.theme-dark .search-box input { background: transparent !important; }
        .app-shell.theme-dark .breadcrumb { color: #a8b7ca; }
        .app-shell.theme-dark .breadcrumb strong { color: #e5edf7; }
        .app-shell.theme-dark .section-heading,
        .app-shell.theme-dark .detail-row { border-color: #2a3a50; }
        .app-shell.theme-dark table th { background: #1b2a40 !important; color: #e5edf7; }
        .app-shell.theme-dark table td { border-color: #2a3a50 !important; color: #dce6f2; }
        .app-shell.theme-dark footer { color: #91a2b8; }
        .app-shell.theme-dark .recommendation-panel,
        .app-shell.theme-dark [style*="background: rgb(247, 249, 250)"],
        .app-shell.theme-dark [style*="background: #f7f9fa"] { background: #1b2a40 !important; color: #e5edf7 !important; }
        .app-shell.theme-dark .panel p { color: #a8b7ca; }
        .app-shell.theme-dark .error-message {
          display: block;
          padding: 11px 13px;
          border: 1px solid #7f3b48 !important;
          border-radius: 9px;
          background: #3a202b !important;
          color: #ffb8c2 !important;
        }
        .app-shell.theme-dark .success-message {
          color: #75ddb0 !important;
        }
        .app-shell.theme-dark .panel a { color: #8db7ff; }
        .app-shell.theme-dark .panel button:not(.primary-button) { color: #e5edf7; }
        .app-shell.theme-dark .mobile-backdrop { background: rgba(0,0,0,.6); }
      `}</style>
      <div className={`app-shell ${appSettings.theme === "dark" ? "theme-dark" : "theme-light"}`}>
      <aside className={`sidebar ${mobileOpen ? "sidebar-open" : ""}`}>
        <div className="brand">
          <div className="brand-mark">
            <Navigation size={21} />
          </div>

          <div>
            <strong>ROUTEWISE</strong>
            <span>FLEET INTELLIGENCE</span>
          </div>

          <button
            className="mobile-close"
            onClick={() => setMobileOpen(false)}
          >
            <X />
          </button>
        </div>

        <div className="workspace-label">WORKSPACE</div>

        <nav>
          {navigation.map(({ label, icon: Icon }) => (
            <button
              key={label}
              className={`nav-item ${page === label ? "active" : ""}`}
              onClick={() => {
                setPage(label);
                setMobileOpen(false);
              }}
            >
              <Icon size={18} />
              <span>{label}</span>
              {label === "Road Alerts" && <i className="nav-dot" />}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <button
            className={`nav-item ${page === "Settings" ? "active" : ""}`}
            onClick={() => {
              setPage("Settings");
              setMobileOpen(false);
            }}
          >
            <Settings size={18} />
            <span>Settings</span>
          </button>

          <div className="profile-mini">
            <div className="avatar">D</div>

            <div>
              <strong>Dispatcher</strong>
              <span>Fleet Manager</span>
            </div>

            <ChevronDown size={15} />
          </div>
        </div>
      </aside>

      {mobileOpen && (
        <div
          className="mobile-backdrop"
          onClick={() => setMobileOpen(false)}
        />
      )}

      <main className="main-area">
        <header className="topbar">
          <button
            className="mobile-menu"
            onClick={() => setMobileOpen(true)}
          >
            <Menu />
          </button>

          <div className="breadcrumb">
            Workspace <span>/</span> <strong>{page}</strong>
          </div>

          <div className="topbar-right">
            <div className="search-box">
              <Search size={16} />
              <input placeholder="Search anything..." />
            </div>

            <button
              className="icon-button"
              aria-label="Notifications"
            >
              <Bell size={19} />
              <i />
            </button>

            <div className="top-avatar">D</div>
          </div>
        </header>

        <div className="page-content">
          {page === "Overview" ? (
            <Overview
              setPage={setPage}
              routes={routes}
              trip={trip}
            />
          ) : page === "Route Planner" ? (
            <RoutePlanner
              routes={routes}
              setRoutes={setRoutes}
              trip={trip}
              setTrip={setTrip}
              truckProfile={truckProfile}
              appSettings={appSettings}
            />
          ) : page === "Weather Intelligence" ? (
            <WeatherIntelligence
              routes={routes}
              trip={trip}
              theme={appSettings.theme}
            />
          ) : page === "Road Alerts" ? (
            <RoadAlerts routes={routes} trip={trip} />
          ) : page === "Fuel Stops" ? (
            <FuelStops routes={routes} trip={trip} />
          ) : page === "Fuel & Toll Expense" ? (
            <FuelTollExpense routes={routes} trip={trip} truckProfile={truckProfile} />
          ) : page === "Truck Profile" ? (
            <TruckProfile profile={truckProfile} setProfile={setTruckProfile} />
          ) : page === "Settings" ? (
            <AppSettings settings={appSettings} setSettings={setAppSettings} />
          ) : (
            <div className="panel placeholder-panel">
              <h2>{page}</h2>
              <p className="muted">This section is not part of the current prototype scope.</p>
            </div>
          )}

          <footer>
            RouteWise <span>·</span> Intelligent Weather-Aware Truck Routing
            <span>·</span> Prototype
          </footer>
        </div>
      </main>
      </div>
    </>
  );
}