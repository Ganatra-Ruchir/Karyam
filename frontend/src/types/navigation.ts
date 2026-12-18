/**
 * Navigation type definitions
 * Used by the sidebar navigation system for menu structure and role-based visibility.
 */

export interface MenuSection {
  /** Section title displayed above the group of items */
  title: string;
  /** Menu items within this section */
  items: MenuItem[];
  /** Roles that can see this section (if omitted, visible to all) */
  roles?: string[];
}

export interface MenuItem {
  /** Route path for navigation */
  path: string;
  /** Display name of the menu item */
  name: string;
  /** Lucide icon name */
  icon: string;
  /** Notification badge count */
  badge?: number;
  /** Roles that can see this item (if omitted, visible to all) */
  roles?: string[];
  /** Permission-based access flag */
  access?: boolean;
  /** Nested sub-menu items */
  subItems?: SubMenuItem[];
}

export interface SubMenuItem {
  /** Route path for navigation */
  path: string;
  /** Display name of the sub-menu item */
  name: string;
  /** Roles that can see this item (if omitted, visible to all) */
  roles?: string[];
}

/** Full navigation configuration consumed by the sidebar */
export interface NavigationConfig {
  sections: MenuSection[];
}
