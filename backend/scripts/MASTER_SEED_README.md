# Master Seed Script

This script clears all existing data and seeds the database with realistic, interconnected data for the entire ERP system.

## What It Does

1. **Clears all existing data** from all collections
2. **Seeds realistic data** with proper relationships:
   - 32 Permissions across all categories
   - 4 Custom Roles (Sales Manager, Inventory Manager, HR Manager, Project Manager)
   - 150 Users (1 ROOT + 149 role-based users)
   - 150 Employees with manager relationships
   - 200 Customers (wholesale, regular, VIP)
   - 100 Suppliers
   - 500 Products linked to suppliers
   - 500 Inventory items linked to products
   - 150 Projects with managers and teams
   - 800 Tasks assigned to employees
   - 1000 Orders from customers
   - 9000+ Attendance records (90 days for 150 employees)

## Usage

```bash
cd backend
npm run master-seed
```

## Login Credentials

After seeding, you can login with:

- **Root Admin**: root@erp.com / password123
- **Any User**: user1@erp.com to user149@erp.com / password123

## Data Relationships

- Employees are linked to Users
- Employees have manager relationships
- Products are linked to Suppliers
- Inventory items are linked to Products
- Projects have managers and team members (Employees)
- Tasks are assigned to Employees and belong to Projects
- Orders are placed by Customers and contain Products
- Attendance records are linked to Employees

## Realistic Data

All data uses realistic:
- Names and contact information
- Addresses across different US cities
- Business scenarios and relationships
- Dates and timestamps
- Financial amounts and quantities
- Status values and progress indicators
