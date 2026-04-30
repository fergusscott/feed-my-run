"use client";

import { useEffect, useRef, useState, useCallback, useMemo } from "react";
import ElevationChart from "./ElevationChart";
import { usePostHog } from "posthog-js/react";

async function waitForGoogleMaps() {
  while (!window.google?.maps?.importLibrary) {
    await new Promise((r) => setTimeout(r, 50));
  }
}

const INCLUDED_TYPES = ["gas_station", "convenience_store", "grocery_store", "supermarket"];

const TYPE_LABELS: Record<string, string> = {
  gas_station: "Gas Station",
  convenience_store: "Convenience Store",
  grocery_store: "Grocery Store",
  supermarket: "Supermarket",
};

interface Stop {
  name: string;
  address: string;
  types: string[];
  location: google.maps.LatLngLiteral;
  id: string;
}

interface Segment {
  path: google.maps.LatLngLiteral[];
  distanceMeters: number;
}

function generateGPX(
  segments: Segment[],
  elevationData: { elevation: number }[]
): string {
  const fullPath = segments.flatMap((s) => s.path);
  if (fullPath.length === 0) return "";

  const trkpts = fullPath
    .map((point, i) => {
      let ele = "";
      if (elevationData.length >= 2) {
        const ratio = i / (fullPath.length - 1);
        const ei = Math.round(ratio * (elevationData.length - 1));
        ele = `\n        <ele>${elevationData[ei].elevation.toFixed(1)}</ele>`;
      }
      return `      <trkpt lat="${point.lat.toFixed(6)}" lon="${point.lng.toFixed(6)}">${ele}\n      </trkpt>`;
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Feed My Run"
  xmlns="http://www.topografix.com/GPX/1/1"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">
  <metadata>
    <name>Feed My Run Route</name>
    <time>${new Date().toISOString()}</time>
  </metadata>
  <trk>
    <name>Running Route</name>
    <trkseg>
${trkpts}
    </trkseg>
  </trk>
</gpx>`;
}

export default function Map() {
  const mapRef = useRef<HTMLDivElement>(null);
  const locationSearchRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<google.maps.Map | null>(null);
  const routePolylineRef = useRef<google.maps.Polyline | null>(null);
  const pointMarkersRef = useRef<google.maps.Marker[]>([]);
  const stopMarkersRef = useRef<google.maps.Marker[]>([]);
  const segmentLoadingRef = useRef(false);
  const trailsOverlayRef = useRef<object | null>(null);

  // Always-current refs — read inside the stable click listener
  const waypointsRef = useRef<google.maps.LatLngLiteral[]>([]);
  const routingModeRef = useRef<"road" | "trail">("road");

  const [mapReady, setMapReady] = useState(false);
  const [mapType, setMapType] = useState("roadmap");
  const [routingMode, setRoutingMode] = useState<"road" | "trail">("road");
  const [waypoints, setWaypoints] = useState<google.maps.LatLngLiteral[]>([]);
  const [segments, setSegments] = useState<Segment[]>([]);
  const [segmentLoading, setSegmentLoading] = useState(false);
  const [stops, setStops] = useState<Stop[]>([]);
  const [stopsLoading, setStopsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [elevationData, setElevationData] = useState<{ elevation: number }[]>([]);

  const posthog = usePostHog();

  // Keep refs in sync every render so stable listeners always see latest values
  waypointsRef.current = waypoints;
  routingModeRef.current = routingMode;

  // ── Map initialisation ────────────────────────────────────────────────────
  useEffect(() => {
    waitForGoogleMaps().then(async () => {
      await Promise.all([
        google.maps.importLibrary("maps"),
        google.maps.importLibrary("places"),
        google.maps.importLibrary("geometry"),
      ]);

      if (!mapRef.current || mapInstanceRef.current) return;

      const map = new google.maps.Map(mapRef.current, {
        center: { lat: 40.7128, lng: -74.006 },
        zoom: 13,
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: false,
        draggableCursor: "crosshair",
      });

      mapInstanceRef.current = map;
      setMapReady(true);

      if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(({ coords }) => {
          map.setCenter({ lat: coords.latitude, lng: coords.longitude });
        });
      }

      // Location search box
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const PlaceAutocompleteElement = ((window as any).google.maps.places as any).PlaceAutocompleteElement;
      if (locationSearchRef.current && !locationSearchRef.current.hasChildNodes()) {
        const searchAC = new PlaceAutocompleteElement();
        locationSearchRef.current.appendChild(searchAC);
        searchAC.addEventListener("gmp-select", async (e: any) => {
          const place = e.placePrediction.toPlace();
          await place.fetchFields({ fields: ["location", "viewport"] });
          if (place.location) {
            map.panTo(place.location);
            map.setZoom(14);
          } else if (place.viewport) {
            map.fitBounds(place.viewport);
          }
        });
      }
    });
  }, []);

  // ── Shared segment router (Google for road, ORS for trail) ───────────────
  const routeSegment = useCallback(
    async (
      from: { lat: number; lng: number },
      to: { lat: number; lng: number }
    ): Promise<Segment | null> => {
      if (routingModeRef.current === "trail") {
        const key = process.env.NEXT_PUBLIC_ORS_API_KEY!;
        try {
          const res = await fetch(
            "https://api.openrouteservice.org/v2/directions/foot-hiking/geojson",
            {
              method: "POST",
              headers: {
                Authorization: key,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                coordinates: [
                  [from.lng, from.lat],
                  [to.lng, to.lat],
                ],
              }),
            }
          );
          if (!res.ok) return null;
          const data = await res.json();
          const coords: [number, number][] = data.features[0].geometry.coordinates;
          const distanceMeters: number =
            data.features[0].properties.segments[0].distance;
          return {
            path: coords.map(([lng, lat]) => ({ lat, lng })),
            distanceMeters,
          };
        } catch {
          return null;
        }
      }

      // Road mode — Google Directions
      return new Promise((resolve) => {
        new google.maps.DirectionsService().route(
          { origin: from, destination: to, travelMode: google.maps.TravelMode.WALKING },
          (result: any, status: any) => {
            if (status === "OK" && result) {
              const path = result.routes[0].overview_path.map((p: any) => ({
                lat: p.lat(),
                lng: p.lng(),
              }));
              resolve({ path, distanceMeters: result.routes[0].legs[0].distance?.value ?? 0 });
            } else {
              resolve(null);
            }
          }
        );
      });
    },
    [] // routingModeRef is a ref so doesn't need to be in deps
  );

  // ── Map click → route a new segment ──────────────────────────────────────
  useEffect(() => {
    if (!mapReady || !mapInstanceRef.current) return;

    const listener = mapInstanceRef.current.addListener(
      "click",
      (e: google.maps.MapMouseEvent) => {
        if (!e.latLng || segmentLoadingRef.current) return;

        const newPoint = { lat: e.latLng.lat(), lng: e.latLng.lng() };
        const current = waypointsRef.current;

        // First point — just drop a pin
        if (current.length === 0) {
          setWaypoints([newPoint]);
          return;
        }

        const last = current[current.length - 1];
        segmentLoadingRef.current = true;
        setSegmentLoading(true);
        setError(null);

        routeSegment(last, newPoint).then((seg) => {
          if (seg) {
            setSegments((prev) => {
              const next = [...prev, seg];
              posthog.capture("segment_added", {
                segment_count: next.length,
                routing_mode: routingModeRef.current,
                distance_km: +(next.reduce((s, x) => s + x.distanceMeters, 0) / 1000).toFixed(2),
              });
              return next;
            });
            setWaypoints((prev) => [...prev, newPoint]);
          } else {
            posthog.capture("routing_error", { routing_mode: routingModeRef.current });
            setError("Couldn't route to that point — try somewhere on a path or road.");
          }
          segmentLoadingRef.current = false;
          setSegmentLoading(false);
        });
      }
    );

    return () => google.maps.event.removeListener(listener);
  }, [mapReady]);

  // ── Redraw polyline whenever segments change ──────────────────────────────
  useEffect(() => {
    if (!mapReady || !mapInstanceRef.current) return;

    if (segments.length === 0) {
      routePolylineRef.current?.setMap(null);
      routePolylineRef.current = null;
      return;
    }

    const fullPath = segments.flatMap((s) => s.path);

    if (!routePolylineRef.current) {
      routePolylineRef.current = new google.maps.Polyline({
        path: fullPath,
        geodesic: true,
        strokeColor: "#f97316",
        strokeWeight: 5,
        map: mapInstanceRef.current,
      });
    } else {
      routePolylineRef.current.setPath(fullPath);
    }
  }, [segments, mapReady]);

  // ── Fetch elevation profile whenever route changes ───────────────────────
  useEffect(() => {
    if (!mapReady || segments.length === 0) {
      setElevationData([]);
      return;
    }

    const fullPath = segments.flatMap((s) =>
      s.path.map((p) => new google.maps.LatLng(p.lat, p.lng))
    );

    new google.maps.ElevationService().getElevationAlongPath(
      { path: fullPath, samples: 256 },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (results: any, status: any) => {
        if (status === "OK" && results) {
          setElevationData(results.map((r: any) => ({ elevation: r.elevation as number })));
        }
      }
    );
  }, [segments, mapReady]);

  // ── Redraw waypoint markers ───────────────────────────────────────────────
  useEffect(() => {
    if (!mapReady || !mapInstanceRef.current) return;

    pointMarkersRef.current.forEach((m) => m.setMap(null));
    pointMarkersRef.current = [];

    if (waypoints.length === 0) return;

    const isClosed =
      waypoints.length >= 3 &&
      waypoints[0].lat === waypoints[waypoints.length - 1].lat &&
      waypoints[0].lng === waypoints[waypoints.length - 1].lng;

    // Don't render the duplicate closing point as a separate dot
    const visible = isClosed ? waypoints.slice(0, -1) : waypoints;

    visible.forEach((point, i) => {
      const isStart = i === 0;
      const isEnd = !isClosed && i === visible.length - 1;
      const marker = new google.maps.Marker({
        position: point,
        map: mapInstanceRef.current!,
        icon: {
          path: google.maps.SymbolPath.CIRCLE,
          scale: isStart ? 9 : isEnd ? 7 : 5,
          fillColor: isStart ? "#22c55e" : "#f97316",
          fillOpacity: 1,
          strokeColor: "#fff",
          strokeWeight: 2,
        },
        zIndex: isStart ? 20 : isEnd ? 15 : 5,
      });
      pointMarkersRef.current.push(marker);
    });
  }, [waypoints, mapReady]);

  // ── Route controls ────────────────────────────────────────────────────────
  const handleUndo = useCallback(() => {
    posthog.capture("route_undo", { segment_count: segments.length });
    setSegments((prev) => prev.slice(0, -1));
    setWaypoints((prev) => (prev.length <= 1 ? [] : prev.slice(0, -1)));
    setError(null);
  }, [posthog, segments.length]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "z" && (e.ctrlKey || e.metaKey) && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleUndo]);

  const handleCloseRoute = useCallback(() => {
    const current = waypointsRef.current;
    if (current.length < 3 || segmentLoadingRef.current) return;

    segmentLoadingRef.current = true;
    setSegmentLoading(true);
    setError(null);

    routeSegment(current[current.length - 1], current[0]).then((seg) => {
      if (seg) {
        setSegments((prev) => {
          const next = [...prev, seg];
          posthog.capture("route_closed", {
            segment_count: next.length,
            distance_km: +(next.reduce((s, x) => s + x.distanceMeters, 0) / 1000).toFixed(2),
          });
          return next;
        });
        setWaypoints((prev) => [...prev, current[0]]);
      } else {
        setError("Couldn't close the route — try a different end point.");
      }
      segmentLoadingRef.current = false;
      setSegmentLoading(false);
    });
  }, [routeSegment, posthog]);

  const handleDownloadGPX = useCallback(() => {
    const gpx = generateGPX(segments, elevationData);
    if (!gpx) return;
    posthog.capture("gpx_downloaded", {
      distance_km: +(segments.reduce((s, x) => s + x.distanceMeters, 0) / 1000).toFixed(2),
    });
    const blob = new Blob([gpx], { type: "application/gpx+xml" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "feed-my-run-route.gpx";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [segments, elevationData]);

  const handleMapTypeChange = useCallback((type: string) => {
    setMapType(type);
    posthog.capture("map_type_changed", { map_type: type });
    if (type !== "terrain" && routingModeRef.current === "trail") {
      setRoutingMode("road");
      posthog.capture("routing_mode_changed", { mode: "road" });
    }
    const map = mapInstanceRef.current;
    if (!map) return;
    map.setMapTypeId(type);

    // Remove existing trails overlay
    if (trailsOverlayRef.current) {
      const overlays = map.overlayMapTypes;
      for (let i = 0; i < overlays.getLength(); i++) {
        if (overlays.getAt(i) === trailsOverlayRef.current) {
          overlays.removeAt(i);
          break;
        }
      }
      trailsOverlayRef.current = null;
    }

    // Add Waymarked Trails overlay on terrain mode
    if (type === "terrain") {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const g = (window as any).google.maps;
      const overlay = new g.ImageMapType({
        getTileUrl: (coord: any, zoom: any) =>
          `https://tile.waymarkedtrails.org/hiking/${zoom}/${coord.x}/${coord.y}.png`,
        tileSize: new g.Size(256, 256),
        opacity: 0.8,
        name: "Trails",
      });
      map.overlayMapTypes.push(overlay);
      trailsOverlayRef.current = overlay;
    }
  }, []);

  const clearStopMarkers = useCallback(() => {
    stopMarkersRef.current.forEach((m) => m.setMap(null));
    stopMarkersRef.current = [];
  }, []);

  const handleClearRoute = useCallback(() => {
    posthog.capture("route_cleared");
    setWaypoints([]);
    setSegments([]);
    setStops([]);
    setError(null);
    clearStopMarkers();
  }, [clearStopMarkers, posthog]);

  // ── Find stops along built route ──────────────────────────────────────────
  const handleFindStops = useCallback(async () => {
    if (segments.length === 0) return;
    posthog.capture("find_refueling_started", {
      segment_count: segments.length,
      distance_km: +(segments.reduce((s, x) => s + x.distanceMeters, 0) / 1000).toFixed(2),
    });
    setStopsLoading(true);
    setError(null);
    clearStopMarkers();
    setStops([]);

    const { Place } = (await google.maps.importLibrary("places")) as google.maps.PlacesLibrary;

    const fullPath = segments.flatMap((s) =>
      s.path.map((p) => new google.maps.LatLng(p.lat, p.lng))
    );

    const sampleEvery = Math.max(1, Math.floor(fullPath.length / 20));
    const samplePoints = fullPath.filter((_, i) => i % sampleEvery === 0);

    const foundStops: Stop[] = [];
    const seenIds = new Set<string>();

    await Promise.all(
      samplePoints.map(async (point) => {
        try {
          const { places } = await Place.searchNearby({
            fields: ["displayName", "formattedAddress", "location", "types", "id"],
            locationRestriction: { center: point, radius: 400 },
            includedTypes: INCLUDED_TYPES,
            maxResultCount: 20,
          });
          places.forEach((place) => {
            const id = place.id ?? "";
            if (!id || seenIds.has(id)) return;
            seenIds.add(id);
            foundStops.push({
              name: place.displayName ?? "Unknown",
              address: place.formattedAddress ?? "",
              types: (place.types ?? []) as string[],
              location: { lat: place.location!.lat(), lng: place.location!.lng() },
              id,
            });
          });
        } catch {
          // skip failed point
        }
      })
    );

    foundStops.forEach((stop) => {
      const marker = new google.maps.Marker({
        position: stop.location,
        map: mapInstanceRef.current!,
        title: stop.name,
        icon: { url: "https://maps.google.com/mapfiles/ms/icons/blue-dot.png" },
      });
      const infoWindow = new google.maps.InfoWindow({
        content: `<div style="font-family:sans-serif;max-width:200px">
          <strong>${stop.name}</strong><br/>
          <span style="color:#666;font-size:12px">${stop.address}</span><br/>
          <span style="color:#f97316;font-size:11px">${stop.types
            .filter((t) => INCLUDED_TYPES.includes(t))
            .map((t) => TYPE_LABELS[t] ?? t)
            .join(", ")}</span>
        </div>`,
      });
      marker.addListener("click", () => infoWindow.open(mapInstanceRef.current, marker));
      stopMarkersRef.current.push(marker);
    });

    setStops(foundStops);
    setStopsLoading(false);
    posthog.capture("find_refueling_completed", {
      results_count: foundStops.length,
      distance_km: +(segments.reduce((s, x) => s + x.distanceMeters, 0) / 1000).toFixed(2),
    });
  }, [segments, clearStopMarkers, posthog]);

  // ── Derived values ────────────────────────────────────────────────────────
  const totalMeters = segments.reduce((sum, s) => sum + s.distanceMeters, 0);

  const { totalGainFt, totalLossFt } = useMemo(() => {
    let gain = 0;
    let loss = 0;
    for (let i = 1; i < elevationData.length; i++) {
      const diff = elevationData[i].elevation - elevationData[i - 1].elevation;
      if (diff > 0) gain += diff;
      else loss += Math.abs(diff);
    }
    return {
      totalGainFt: Math.round(gain * 3.28084),
      totalLossFt: Math.round(loss * 3.28084),
    };
  }, [elevationData]);

  const isClosed =
    waypoints.length >= 3 &&
    waypoints[0].lat === waypoints[waypoints.length - 1].lat &&
    waypoints[0].lng === waypoints[waypoints.length - 1].lng;

  const primaryType = (types: string[]) => {
    for (const t of INCLUDED_TYPES) {
      if (types.includes(t)) return TYPE_LABELS[t];
    }
    return "Store";
  };

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="flex h-full">
        {/* Map */}
        <div className="flex-1 relative order-last">
          <div ref={mapRef} className="w-full h-full" />

          {/* Map type selector — top left */}
          <div className="absolute top-3 left-3 flex bg-white rounded-lg shadow border border-gray-200 z-10 overflow-hidden">
            {(["roadmap", "satellite", "hybrid", "terrain"] as const).map((type) => (
              <button
                key={type}
                onClick={() => handleMapTypeChange(type)}
                className={`px-2.5 py-1.5 text-xs font-medium capitalize transition-colors border-r border-gray-200 last:border-r-0 ${
                  mapType === type
                    ? "bg-purple-400 text-white"
                    : "text-gray-600 hover:bg-gray-50"
                }`}
              >
                {type === "roadmap" ? "Road" : type.charAt(0).toUpperCase() + type.slice(1)}
              </button>
            ))}
          </div>

          {/* Floating toolbar — left side, vertical */}
          {waypoints.length > 0 && (
            <div className="absolute left-4 top-1/2 -translate-y-1/2 flex flex-col items-stretch gap-3 bg-white rounded-2xl shadow-xl px-2.5 py-6 z-10 border border-gray-100 w-24">
              {segmentLoading ? (
                <span className="text-xs text-purple-400 font-medium animate-pulse text-center py-0.5">
                  Routing…
                </span>
              ) : totalMeters > 0 ? (
                <div className="text-center py-0.5">
                  <p className="text-xs font-bold text-gray-700">{(totalMeters / 1000).toFixed(2)} km</p>
                  <p className="text-xs text-gray-400">{(totalMeters / 1609.34).toFixed(2)} mi</p>
                </div>
              ) : null}

              <div className="h-px bg-gray-200 my-1" />

              <button
                onClick={handleUndo}
                disabled={waypoints.length === 0 || segmentLoading}
                className="text-xs py-3 rounded-lg hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors text-gray-700 font-medium"
              >
                ↩ Undo
              </button>

              <button
                onClick={handleCloseRoute}
                disabled={waypoints.length < 3 || isClosed || segmentLoading}
                className="text-xs py-3 rounded-lg hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors text-gray-700 font-medium"
              >
                ⬡ Close
              </button>

              <button
                onClick={handleClearRoute}
                disabled={segmentLoading}
                className="text-xs py-3 rounded-lg hover:bg-red-50 text-red-500 hover:text-red-600 disabled:opacity-40 transition-colors font-medium"
              >
                ✕ Clear
              </button>

              <div className="h-px bg-gray-200 my-1" />

              <button
                onClick={handleFindStops}
                disabled={stopsLoading || segments.length === 0 || segmentLoading}
                className="text-xs py-3 rounded-lg bg-purple-400 hover:bg-purple-500 disabled:bg-purple-200 text-white font-medium transition-colors leading-tight"
              >
                {stopsLoading ? "Searching…" : "Find\nRefueling"}
              </button>

              <button
                onClick={handleDownloadGPX}
                disabled={segments.length === 0 || segmentLoading}
                title="Download route as GPX"
                className="text-xs py-3 rounded-lg bg-gray-700 hover:bg-gray-800 disabled:bg-gray-300 text-white font-medium transition-colors"
              >
                ↓ GPX
              </button>
            </div>
          )}
        </div>

        {/* Sidebar */}
        <div className="w-[22rem] bg-gray-50 border-r border-gray-200 flex flex-col overflow-hidden order-first">
          {/* Title */}
          <div className="bg-purple-400 text-white px-5 py-4 flex items-center gap-3">
            <span className="text-2xl">🏃</span>
            <div>
              <h1 className="text-xl font-bold leading-none">Feed My Run</h1>
              <p className="text-purple-100 text-sm">Find fuel stops along your route</p>
            </div>
          </div>

          {/* Hint */}
          {waypoints.length === 0 && (
            <div className="bg-purple-50 border-b border-purple-100 px-4 py-2.5 text-sm text-purple-700">
              Click anywhere on the map to start building your route
            </div>
          )}

          {/* Location search + routing mode */}
          <div className="px-4 py-3 border-b border-gray-200 bg-white">
            <div className="flex items-center justify-between mb-2">
              <p className="text-sm font-medium text-gray-400 uppercase tracking-wide">Go to location</p>
              <div className="flex rounded-md overflow-hidden border border-gray-200">
                <button
                  onClick={() => { setRoutingMode("road"); posthog.capture("routing_mode_changed", { mode: "road" }); }}
                  className={`px-3 py-1.5 text-sm font-medium transition-colors ${
                    routingMode === "road"
                      ? "bg-purple-400 text-white"
                      : "text-gray-500 hover:bg-gray-50"
                  }`}
                >
                  Road
                </button>
                <button
                  onClick={() => { setRoutingMode("trail"); posthog.capture("routing_mode_changed", { mode: "trail" }); handleMapTypeChange("terrain"); }}
                  className={`px-3 py-1.5 text-sm font-medium transition-colors border-l border-gray-200 ${
                    routingMode === "trail"
                      ? "bg-purple-400 text-white"
                      : "text-gray-500 hover:bg-gray-50"
                  }`}
                >
                  Trail
                </button>
              </div>
            </div>
            <div ref={locationSearchRef} className="w-full" />
            {mapType !== "terrain" && (
              <p className="text-sm text-gray-400 mt-2">
                Use <button onClick={() => handleMapTypeChange("terrain")} className="text-purple-400 hover:underline font-medium">Terrain</button> to show trail maps
              </p>
            )}
          </div>
          <div className="px-5 py-4 border-b border-gray-200 bg-white">
            {totalMeters > 0 ? (
              <div>
                <p className="text-base font-semibold text-gray-700">Route distance</p>
                <p className="text-xl font-bold text-purple-400">
                  {(totalMeters / 1000).toFixed(2)} km
                </p>
                <p className="text-base text-gray-400">
                  {(totalMeters / 1609.34).toFixed(2)} mi
                </p>
              </div>
            ) : (
              <p className="text-base text-gray-400">Click the map to build your route</p>
            )}
            {stops.length > 0 && (
              <p className="text-sm text-gray-500 mt-1">
                {stops.length} refueling option{stops.length !== 1 ? "s" : ""} found
              </p>
            )}
          </div>

          <ElevationChart
            data={elevationData}
            totalGainFt={totalGainFt}
            totalLossFt={totalLossFt}
          />

          {error && (
            <div className="mx-4 mt-3 p-3.5 bg-red-50 border border-red-200 rounded-lg text-base text-red-600">
              {error}
            </div>
          )}

          <div className="flex-1 overflow-y-auto">
            {stopsLoading && (
              <div className="flex items-center h-32 px-4 text-gray-400 text-base">
                Searching for refueling options…
              </div>
            )}
            {!stopsLoading && stops.length === 0 && segments.length > 0 && (
              <div className="flex items-center h-32 px-4 text-gray-400 text-base">
                Hit "Find Refueling" to search along your route
              </div>
            )}
            {stops.map((stop) => (
              <div
                key={stop.id}
                className="px-5 py-4 border-b border-gray-100 hover:bg-white transition-colors"
              >
                <p className="text-base font-medium text-gray-800 leading-snug">{stop.name}</p>
                <p className="text-sm text-gray-500 mt-0.5">{stop.address}</p>
                <span className="inline-block mt-1.5 text-sm bg-purple-100 text-purple-500 px-2.5 py-0.5 rounded-full">
                  {primaryType(stop.types)}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
  );
}
