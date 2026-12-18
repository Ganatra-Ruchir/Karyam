"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * `/admin` is a legacy entry point. The working admin surface — user management,
 * roles and permissions, system settings and activity logs — lives at
 * `/dashboard/admin`, which enforces access through RoleGuard rather than the
 * hardcoded role list this page used to carry.
 *
 * The page it replaced was a mockup: all twelve of its tiles pointed at
 * `/admin/*` routes that do not exist, so every click ended on a 404.
 */
export default function AdminRedirect() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/dashboard/admin");
  }, [router]);

  return null;
}
