import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client.js';
import type {
  CurrentOdometersSummary,
  GigPlatform,
  MaintenanceEvent,
  MaintenanceStatus,
  PublicUser,
  Vehicle,
} from '../api/types.js';

const EMPTY_ODOMETERS: CurrentOdometersSummary = {
  globalMax: null,
  byVehicleId: {},
};

/**
 * Shared catalog hook loading user vehicles, custom gig platforms, and maintenance
 * events/reminders without bloating `App.tsx`.
 */
export function useUserCatalog(user: PublicUser | null, refreshToken: number) {
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [platforms, setPlatforms] = useState<GigPlatform[]>([]);
  const [maintenanceEvents, setMaintenanceEvents] = useState<MaintenanceEvent[]>([]);
  const [maintenanceStatuses, setMaintenanceStatuses] = useState<MaintenanceStatus[]>([]);
  const [currentOdometers, setCurrentOdometers] =
    useState<CurrentOdometersSummary>(EMPTY_ODOMETERS);

  const refreshVehicles = useCallback(async () => {
    try {
      const res = await api.listVehicles();
      setVehicles(res.vehicles);
    } catch {
      // Keep prior vehicles state when offline or unreachable.
    }
  }, []);

  const refreshPlatforms = useCallback(async () => {
    try {
      const res = await api.listPlatforms({ includeArchived: true });
      setPlatforms(res.platforms);
    } catch {
      // Keep prior platforms state when offline or unreachable.
    }
  }, []);

  const refreshMaintenance = useCallback(async () => {
    try {
      const res = await api.listMaintenance({ includeArchived: false });
      setMaintenanceEvents(res.events);
      setMaintenanceStatuses(res.statuses);
      setCurrentOdometers(res.currentOdometers);
    } catch {
      // Keep prior maintenance state when offline or unreachable.
    }
  }, []);

  useEffect(() => {
    if (!user) {
      setVehicles([]);
      setPlatforms([]);
      setMaintenanceEvents([]);
      setMaintenanceStatuses([]);
      setCurrentOdometers(EMPTY_ODOMETERS);
      return;
    }
    void refreshVehicles();
    void refreshPlatforms();
    void refreshMaintenance();
  }, [user, refreshToken, refreshVehicles, refreshPlatforms, refreshMaintenance]);

  return {
    vehicles,
    platforms,
    maintenanceEvents,
    maintenanceStatuses,
    currentOdometers,
    refreshVehicles,
    refreshPlatforms,
    refreshMaintenance,
  };
}
