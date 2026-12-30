/** Default starter gig platforms lazily seeded for a new user account. */
export const DEFAULT_GIG_PLATFORMS: readonly string[] = [
  'Uber',
  'DoorDash',
  'Instacart',
  'Spark',
  'Amazon Flex',
  'Lyft',
];

/** Persisted user-managed gig platform synced across Desktop, Mobile PWA, and iOS. */
export interface GigPlatform {
  readonly id: string;
  readonly userId: string;
  readonly name: string;
  readonly sortOrder: number;
  readonly archivedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Validated input for creating a custom gig platform. */
export interface NewGigPlatformInput {
  readonly name: string;
  readonly sortOrder?: number;
}

/** Validated partial update payload for renaming, reordering, or archiving a gig platform. */
export interface UpdateGigPlatformInput {
  readonly name?: string;
  readonly sortOrder?: number;
  readonly archived?: boolean;
}

/** Validated input for atomically reordering a user's gig platforms. */
export interface ReorderGigPlatformsInput {
  readonly orderedIds: readonly string[];
}
