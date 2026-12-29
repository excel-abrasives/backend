import { Prisma, type VisitPhoto } from "@prisma/client";

export const visitDetailInclude = {
  exec: { select: { id: true, name: true } },
  customer: { select: { id: true, name: true } },
  photos: {
    orderBy: [{ receivedAt: "asc" as const }, { id: "asc" as const }],
  },
} satisfies Prisma.VisitInclude;

export type VisitDetailRow = Prisma.VisitGetPayload<{
  include: typeof visitDetailInclude;
}>;

export const visitListInclude = {
  exec: { select: { id: true, name: true } },
  customer: { select: { id: true, name: true } },
  _count: { select: { photos: true } },
} satisfies Prisma.VisitInclude;

export type VisitListRow = Prisma.VisitGetPayload<{
  include: typeof visitListInclude;
}>;

export interface VisitPhotoResponse {
  id: string;
  takenAtDevice: string;
  lat: number;
  lng: number;
  accuracyM: number | null;
  deviceId: string;
  width: number;
  height: number;
  bytes: number;
  sha256: string;
  receivedAt: string;
  fileUrl: string;
}

export interface VisitResponse {
  id: string;
  exec: { id: string; name: string };
  customerId: string | null;
  customer: { id: string; name: string } | null;
  placeName: string;
  lat: number;
  lng: number;
  accuracyM: number | null;
  notes: string | null;
  checkedInAt: string;
  checkedOutAt: string | null;
  receivedAt: string;
  createdAt: string;
  photos: VisitPhotoResponse[];
}

export interface VisitListItem {
  id: string;
  exec: { id: string; name: string };
  customerId: string | null;
  customer: { id: string; name: string } | null;
  placeName: string;
  lat: number;
  lng: number;
  accuracyM: number | null;
  notes: string | null;
  checkedInAt: string;
  checkedOutAt: string | null;
  receivedAt: string;
  createdAt: string;
  photoCount: number;
  syncState: null;
}

export function coordinate(value: Prisma.Decimal | string | number): number {
  return Number(new Prisma.Decimal(value).toFixed(7));
}

export function accuracyValue(
  value: Prisma.Decimal | string | number | null,
): number | null {
  if (value === null) return null;
  return Number(new Prisma.Decimal(value).toFixed(2));
}

export function visitPhotoFileUrl(photoId: string): string {
  return `/api/v1/visits/photos/${photoId}/file`;
}

export function serializeVisitPhoto(photo: VisitPhoto): VisitPhotoResponse {
  return {
    id: photo.id,
    takenAtDevice: photo.takenAtDevice.toISOString(),
    lat: coordinate(photo.lat),
    lng: coordinate(photo.lng),
    accuracyM: accuracyValue(photo.accuracyM),
    deviceId: photo.deviceId,
    width: photo.width,
    height: photo.height,
    bytes: photo.bytes,
    sha256: photo.sha256,
    receivedAt: photo.receivedAt.toISOString(),
    fileUrl: visitPhotoFileUrl(photo.id),
  };
}

export function serializeVisit(row: VisitDetailRow): VisitResponse {
  const receivedAt = row.receivedAt.toISOString();
  return {
    id: row.id,
    exec: { id: row.exec.id, name: row.exec.name },
    customerId: row.customerId,
    customer: row.customer ? { id: row.customer.id, name: row.customer.name } : null,
    placeName: row.placeName,
    lat: coordinate(row.lat),
    lng: coordinate(row.lng),
    accuracyM: accuracyValue(row.accuracyM),
    notes: row.notes,
    checkedInAt: row.checkedInAt.toISOString(),
    checkedOutAt: row.checkedOutAt ? row.checkedOutAt.toISOString() : null,
    receivedAt,
    // visits use received_at as their creation timestamp (docs/database.md).
    createdAt: receivedAt,
    photos: row.photos.map(serializeVisitPhoto),
  };
}

export function serializeVisitListItem(row: VisitListRow): VisitListItem {
  const receivedAt = row.receivedAt.toISOString();
  return {
    id: row.id,
    exec: { id: row.exec.id, name: row.exec.name },
    customerId: row.customerId,
    customer: row.customer ? { id: row.customer.id, name: row.customer.name } : null,
    placeName: row.placeName,
    lat: coordinate(row.lat),
    lng: coordinate(row.lng),
    accuracyM: accuracyValue(row.accuracyM),
    notes: row.notes,
    checkedInAt: row.checkedInAt.toISOString(),
    checkedOutAt: row.checkedOutAt ? row.checkedOutAt.toISOString() : null,
    receivedAt,
    createdAt: receivedAt,
    photoCount: row._count.photos,
    syncState: null,
  };
}
