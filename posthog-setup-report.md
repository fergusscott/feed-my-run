<wizard-report>
# PostHog post-wizard report

The wizard has completed a deep integration of your project. The following changes were made:

- **`instrumentation-client.ts`** (new): Client-side PostHog initialization using the Next.js 15.3+ recommended pattern. Uses `/ingest` as the API host (reverse proxy), enables exception tracking, and references `NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN`.
- **`app/components/PostHogProvider.tsx`** (updated): Removed the `posthog.init()` call from `useEffect` (init now handled by `instrumentation-client.ts`). Kept the `PHProvider` wrapper so `usePostHog()` continues to work in `Map.tsx`.
- **`next.config.ts`** (updated): Added PostHog reverse proxy rewrites (`/ingest/*` → `us.i.posthog.com`) and `skipTrailingSlashRedirect: true`.
- **`.env.local`** (updated): Set `NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN` and `NEXT_PUBLIC_POSTHOG_HOST`.
- **`app/components/Map.tsx`** (updated): Added 3 new events: `route_undo`, `routing_error`, and `find_refueling_started`.

## Events

| Event Name | Description | File |
|---|---|---|
| `segment_added` | User added a new route segment by clicking on the map | `app/components/Map.tsx` |
| `route_closed` | User closed the route loop back to the starting point | `app/components/Map.tsx` |
| `gpx_downloaded` | User downloaded the route as a GPX file | `app/components/Map.tsx` |
| `map_type_changed` | User switched the map type (roadmap, satellite, hybrid, terrain) | `app/components/Map.tsx` |
| `route_cleared` | User cleared the entire route and all stops | `app/components/Map.tsx` |
| `find_refueling_completed` | Refueling stop search completed — bottom of conversion funnel | `app/components/Map.tsx` |
| `routing_mode_changed` | User switched routing mode between road and trail | `app/components/Map.tsx` |
| `route_undo` | *(new)* User undid the last route segment | `app/components/Map.tsx` |
| `routing_error` | *(new)* Routing failed to find a path between two points | `app/components/Map.tsx` |
| `find_refueling_started` | *(new)* User clicked Find Refueling — top of conversion funnel | `app/components/Map.tsx` |

## Next steps

We've built some insights and a dashboard for you to keep an eye on user behavior, based on the events we just instrumented:

- **Dashboard — Analytics basics**: https://us.posthog.com/project/404022/dashboard/1528487
- **Refueling Funnel** (conversion funnel): https://us.posthog.com/project/404022/insights/p4zjH1Qq
- **Route Building Activity** (segment_added + gpx_downloaded trend): https://us.posthog.com/project/404022/insights/xUqyJ1XO
- **Routing Mode Preference** (road vs trail breakdown): https://us.posthog.com/project/404022/insights/4C8vcQrf
- **Routing Errors vs Successful Segments** (friction signal): https://us.posthog.com/project/404022/insights/aa8mXeSn
- **Route Completion vs Abandonment** (gpx_downloaded vs route_cleared): https://us.posthog.com/project/404022/insights/S6qbF8Ah

### Agent skill

We've left an agent skill folder in your project. You can use this context for further agent development when using Claude Code. This will help ensure the model provides the most up-to-date approaches for integrating PostHog.

</wizard-report>
