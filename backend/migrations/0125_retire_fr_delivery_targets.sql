-- 0125 — retire the internal fr delivery bridge: disable any remaining fr connectors.
--
-- FR (the in-house delivery bridge) was retired on 2026-12-19: Keycloak realm `fr` and the
-- secure-apps client `commonpractice-bridge` were deleted, the `fr` namespace is empty, and the
-- FR licence app is gone. The application no longer accepts or dispatches kind = 'fr' (see
-- routes/delivery.ts SUPPORTED_FORWARD_KINDS, and host/delivery/fr.ts was deleted).
--
-- The `delivery_target_kind` enum value 'fr' and historical solution_deliveries rows stay: the
-- enum is a historical record and Postgres cannot drop an enum value without recreating the type,
-- which would put every existing delivery row at risk. Disabling the connector rows makes the
-- live state match the code: an old fr connector is listed nowhere (GET omits retired kinds),
-- cannot be forwarded, and keeps its credentials/history untouched. Idempotent and prod-safe.
UPDATE delivery_targets
   SET enabled = false,
       updated_at = now()
 WHERE kind = 'fr'
   AND enabled = true;
