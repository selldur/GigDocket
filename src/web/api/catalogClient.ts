import type {
  CompleteMaintenanceInput,
  GigPlatform,
  MaintenanceEvent,
  MaintenanceListResponse,
  MaintenanceStatus,
  NewGigPlatformInput,
  NewMaintenanceEventInput,
  ReorderGigPlatformsInput,
  UpdateGigPlatformInput,
  UpdateMaintenanceEventInput,
} from './types.js';

type RequestJsonFn = <T>(
  path: string,
  options?: { method?: string; body?: unknown },
) => Promise<T>;

/** Creates API methods for user-managed gig platforms and maintenance events. */
export function createCatalogApi(requestJson: RequestJsonFn) {
  return {
    listPlatforms: (options?: { includeArchived?: boolean }) =>
      requestJson<{ platforms: GigPlatform[] }>(
        options?.includeArchived
          ? '/api/platforms?includeArchived=true'
          : '/api/platforms',
      ),

    createPlatform: (payload: NewGigPlatformInput) =>
      requestJson<{ platform: GigPlatform }>('/api/platforms', {
        method: 'POST',
        body: payload,
      }),

    updatePlatform: (id: string, payload: UpdateGigPlatformInput) =>
      requestJson<{ platform: GigPlatform }>(
        `/api/platforms/${encodeURIComponent(id)}`,
        {
          method: 'PATCH',
          body: payload,
        },
      ),

    reorderPlatforms: (payload: ReorderGigPlatformsInput) =>
      requestJson<{ platforms: GigPlatform[] }>('/api/platforms/reorder', {
        method: 'POST',
        body: payload,
      }),

    deletePlatform: (id: string) =>
      requestJson<{ deleted: boolean }>(
        `/api/platforms/${encodeURIComponent(id)}`,
        {
          method: 'DELETE',
        },
      ),

    listMaintenance: (options?: { vehicleId?: string; includeArchived?: boolean }) => {
      const qs = new URLSearchParams();
      if (options?.vehicleId) qs.set('vehicleId', options.vehicleId);
      if (options?.includeArchived) qs.set('includeArchived', 'true');
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      return requestJson<MaintenanceListResponse>(`/api/maintenance${suffix}`);
    },

    createMaintenance: (payload: NewMaintenanceEventInput) =>
      requestJson<{ event: MaintenanceEvent; status: MaintenanceStatus }>(
        '/api/maintenance',
        {
          method: 'POST',
          body: payload,
        },
      ),

    updateMaintenance: (id: string, payload: UpdateMaintenanceEventInput) =>
      requestJson<{ event: MaintenanceEvent; status: MaintenanceStatus }>(
        `/api/maintenance/${encodeURIComponent(id)}`,
        {
          method: 'PATCH',
          body: payload,
        },
      ),

    completeMaintenance: (id: string, payload: CompleteMaintenanceInput = {}) =>
      requestJson<{ event: MaintenanceEvent; status: MaintenanceStatus }>(
        `/api/maintenance/${encodeURIComponent(id)}/complete`,
        {
          method: 'POST',
          body: payload,
        },
      ),

    deleteMaintenance: (id: string) =>
      requestJson<{ deleted: boolean }>(
        `/api/maintenance/${encodeURIComponent(id)}`,
        {
          method: 'DELETE',
        },
      ),
  };
}
