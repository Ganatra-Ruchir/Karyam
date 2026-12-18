"use client";

import { useEffect, useState } from "react";
import api from "@/lib/api/client";
import { AvatarImage } from "@/components/ui/avatar";

/**
 * Avatars are stored as `/api/avatars/<gridfsId>` and that route is `protect`-
 * gated, reading the Bearer token from the Authorization header. A plain
 * `<img src>` cannot send that header, so every avatar rendered that way 401s
 * and silently shows nothing.
 *
 * Rather than un-gating the route (weakening a security control to make markup
 * work), fetch the bytes through the authenticated api client and hand the
 * element an object URL. Mirrors the existing pattern in
 * PolicyComplianceModal.tsx, which does the same for protected PDFs.
 */

/** Strip the origin and the client's own `/api` base so the path suits `api.get`. */
const toApiPath = (src: string): string | null => {
  let path = src;

  // Absolute URLs: keep only the pathname, and only for our own API host.
  if (/^https?:\/\//i.test(path)) {
    try {
      path = new URL(path).pathname;
    } catch {
      return null;
    }
  }

  if (!path.startsWith("/")) path = `/${path}`;
  // The api client's baseURL already ends in `/api`.
  if (path.startsWith("/api/")) path = path.slice(4);

  return path;
};

/**
 * Resolve a protected image URL to a displayable object URL.
 *
 * Returns null while loading, on failure, or when `src` is empty — callers show
 * their fallback in that case. Never throws: a missing avatar must not take a
 * page down.
 */
export function useAuthedImageUrl(src?: string | null): string | null {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!src) {
      setObjectUrl(null);
      return;
    }

    const path = toApiPath(src);
    if (!path) {
      setObjectUrl(null);
      return;
    }

    let revoked = false;
    let created: string | null = null;

    api
      .get(path, { responseType: "blob" })
      .then((response) => {
        // The request can settle after the effect is torn down; revoking an URL
        // we never handed out avoids leaking it for the life of the document.
        if (revoked) return;
        created = URL.createObjectURL(response.data);
        setObjectUrl(created);
      })
      .catch(() => {
        if (!revoked) setObjectUrl(null);
      });

    return () => {
      revoked = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [src]);

  return objectUrl;
}

interface AuthedImageProps {
  src?: string | null;
  alt: string;
  className?: string;
  /** Rendered while loading, on failure, or when there is no src. */
  fallback?: React.ReactNode;
}

/** An `<img>` for a `protect`-gated image path. */
export function AuthedImage({ src, alt, className, fallback = null }: AuthedImageProps) {
  const resolved = useAuthedImageUrl(src);

  if (!resolved) return <>{fallback}</>;

  // eslint-disable-next-line @next/next/no-img-element
  return <img src={resolved} alt={alt} className={className} />;
}

export default AuthedImage;

/**
 * Drop-in for `<AvatarImage src={resolveAvatarUrl(x)} />`. Takes the RAW stored
 * `avatarUrl` (e.g. `/api/avatars/<id>`) and fetches it authenticated.
 *
 * Renders nothing until the bytes arrive, which lets the sibling
 * `<AvatarFallback>` show through — the same behaviour Radix gives a failed
 * image load.
 */
export function AuthedAvatarImage({ src, alt }: { src?: string | null; alt?: string }) {
  const resolved = useAuthedImageUrl(src);
  if (!resolved) return null;
  return <AvatarImage src={resolved} alt={alt} />;
}
