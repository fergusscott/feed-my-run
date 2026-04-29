"use client";

import { useEffect, useRef, useState, useCallback } from "react";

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

export default function Map() {
  const mapRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<google.maps.Map | null>(null);
  const routePolylineRef = useRef<google.maps.Polyline | null>(null);
  const pointMarkersRef = useRef<google.maps.Marker[]>([]);
  const stopMarkersRef = useRef<google.maps.Marker[]>([]);
  const segmentLoadingRef = useRef(false);

  // Always-current ref for waypoints — read inside the stable click listener
  const waypointsRef = useRef<google.maps.LatLngLiteral[]>([]);

  const [mapReady, setMapReady] = useState(false);
  const [waypoints, setWaypoints] = useState<google.maps.LatLngLiteral[]>([]);
  const [segments, setSegments] = useState<Segment[]>([]);
  const [segmentLoading, setSegmentLoading] = useState(false);
  const [stops, setStops] = useState<Stop[]>([]);
  const [stopsLoading, setStopsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Keep ref in sync every render so the click handler always sees latest waypoints
  waypointsRef.current = waypoints;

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
    });
  }, []);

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

        new google.maps.DirectionsService().route(
          {
            origin: last,
            destination: newPoint,
            travelMode: google.maps.TravelMode.WALKING,
          },
          (result, status) => {
            if (status === google.maps.DirectionsStatus.OK && result) {
              const path = result.routes[0].overview_path.map((p) => ({
                lat: p.lat(),
                lng: p.lng(),
              }));
              const distanceMeters = result.routes[0].legs[0].distance?.value ?? 0;
              setSegments((prev) => [...prev, { path, distanceMeters }]);
              setWaypoints((prev) => [...prev, newPoint]);
            } else {
              setError("Couldn't route to that point — try somewhere on a path or road.");
            }
            segmentLoadingRef.current = false;
            setSegmentLoading(false);
          }
        );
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
    setSegments((prev) => prev.slice(0, -1));
    setWaypoints((prev) => (prev.length <= 1 ? [] : prev.slice(0, -1)));
    setError(null);
  }, []);

  const handleCloseRoute = useCallback(() => {
    const current = waypointsRef.current;
    if (current.length < 3 || segmentLoadingRef.current) return;

    segmentLoadingRef.current = true;
    setSegmentLoading(true);
    setError(null);

    new google.maps.DirectionsService().route(
      {
        origin: current[current.length - 1],
        destination: current[0],
        travelMode: google.maps.TravelMode.WALKING,
      },
      (result, status) => {
        if (status === google.maps.DirectionsStatus.OK && result) {
          const path = result.routes[0].overview_path.map((p) => ({
            lat: p.lat(),
            lng: p.lng(),
          }));
          const distanceMeters = result.routes[0].legs[0].distance?.value ?? 0;
          setSegments((prev) => [...prev, { path, distanceMeters }]);
          setWaypoints((prev) => [...prev, current[0]]);
        } else {
          setError("Couldn't close the route — try a different end point.");
        }
        segmentLoadingRef.current = false;
        setSegmentLoading(false);
      }
    );
  }, []);

  const clearStopMarkers = useCallback(() => {
    stopMarkersRef.current.forEach((m) => m.setMap(null));
    stopMarkersRef.current = [];
  }, []);

  const handleClearRoute = useCallback(() => {
    setWaypoints([]);
    setSegments([]);
    setStops([]);
    setError(null);
    clearStopMarkers();
  }, [clearStopMarkers]);

  // ── Find stops along built route ──────────────────────────────────────────
  const handleFindStops = useCallback(async () => {
    if (segments.length === 0) return;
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
  }, [segments, clearStopMarkers]);

  // ── Derived values ────────────────────────────────────────────────────────
  const totalMeters = segments.reduce((sum, s) => sum + s.distanceMeters, 0);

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
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="bg-orange-500 text-white px-6 py-4 flex items-center gap-3 shadow-md">
        <span className="text-2xl">🏃</span>
        <div>
          <h1 className="text-xl font-bold leading-none">Feed My Run</h1>
          <p className="text-orange-100 text-sm">Find fuel stops along your route</p>
        </div>
      </div>

      {/* Hint bar */}
      {waypoints.length === 0 && (
        <div className="bg-orange-50 border-b border-orange-100 px-4 py-2 text-sm text-orange-700 text-center">
          Click anywhere on the map to start building your route
        </div>
      )}

      {/* Main content */}
      <div className="flex flex-1 overflow-hidden">
        {/* Map */}
        <div className="flex-1 relative">
          <div ref={mapRef} className="w-full h-full" />

          {/* Floating toolbar */}
          {waypoints.length > 0 && (
            <div className="absolute bottom-5 left-1/2 -translate-x-1/2 flex items-center gap-1.5 bg-white rounded-2xl shadow-xl px-4 py-2.5 z-10 border border-gray-100 whitespace-nowrap">
              {segmentLoading ? (
                <span className="text-xs text-orange-500 font-medium animate-pulse px-1">
                  Routing…
                </span>
              ) : totalMeters > 0 ? (
                <span className="text-sm font-semibold text-gray-700 px-1">
                  {(totalMeters / 1000).toFixed(2)} km &nbsp;·&nbsp;{" "}
                  {(totalMeters / 1609.34).toFixed(2)} mi
                </span>
              ) : null}

              <div className="w-px h-5 bg-gray-200" />

              <button
                onClick={handleUndo}
                disabled={waypoints.length === 0 || segmentLoading}
                className="text-sm px-3 py-1.5 rounded-lg hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors text-gray-700 font-medium"
              >
                ↩ Undo
              </button>

              <button
                onClick={handleCloseRoute}
                disabled={waypoints.length < 3 || isClosed || segmentLoading}
                className="text-sm px-3 py-1.5 rounded-lg hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors text-gray-700 font-medium"
              >
                ⬡ Close
              </button>

              <button
                onClick={handleClearRoute}
                disabled={segmentLoading}
                className="text-sm px-3 py-1.5 rounded-lg hover:bg-red-50 text-red-500 hover:text-red-600 disabled:opacity-40 transition-colors font-medium"
              >
                ✕ Clear
              </button>

              <div className="w-px h-5 bg-gray-200" />

              <button
                onClick={handleFindStops}
                disabled={stopsLoading || segments.length === 0 || segmentLoading}
                className="text-sm px-3 py-1.5 rounded-lg bg-orange-500 hover:bg-orange-600 disabled:bg-orange-300 text-white font-medium transition-colors"
              >
                {stopsLoading ? "Searching…" : "Find Stops"}
              </button>
            </div>
          )}
        </div>

        {/* Sidebar */}
        <div className="w-72 bg-gray-50 border-l border-gray-200 flex flex-col overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-200 bg-white">
            {totalMeters > 0 ? (
              <div>
                <p className="text-sm font-semibold text-gray-700">Route distance</p>
                <p className="text-lg font-bold text-orange-500">
                  {(totalMeters / 1000).toFixed(2)} km
                </p>
                <p className="text-sm text-gray-400">
                  {(totalMeters / 1609.34).toFixed(2)} mi
                </p>
              </div>
            ) : (
              <p className="text-sm text-gray-400">Click the map to build your route</p>
            )}
            {stops.length > 0 && (
              <p className="text-xs text-gray-500 mt-1">
                {stops.length} stop{stops.length !== 1 ? "s" : ""} found nearby
              </p>
            )}
          </div>

          {error && (
            <div className="mx-3 mt-3 p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-600">
              {error}
            </div>
          )}

          <div className="flex-1 overflow-y-auto">
            {stopsLoading && (
              <div className="flex items-center justify-center h-32 text-gray-400 text-sm">
                Searching for stops…
              </div>
            )}
            {!stopsLoading && stops.length === 0 && segments.length > 0 && (
              <div className="flex items-center justify-center h-32 text-gray-400 text-sm text-center px-4">
                Hit "Find Stops" to search along your route
              </div>
            )}
            {stops.map((stop) => (
              <div
                key={stop.id}
                className="px-4 py-3 border-b border-gray-100 hover:bg-white transition-colors"
              >
                <p className="text-sm font-medium text-gray-800 leading-snug">{stop.name}</p>
                <p className="text-xs text-gray-500 mt-0.5">{stop.address}</p>
                <span className="inline-block mt-1 text-xs bg-orange-100 text-orange-600 px-2 py-0.5 rounded-full">
                  {primaryType(stop.types)}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
