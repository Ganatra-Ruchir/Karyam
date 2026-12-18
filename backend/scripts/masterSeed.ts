require('./_guard');
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import bcrypt from 'bcryptjs';
import User from '../src/models/User';
import TeamMember from '../src/models/TeamMember';
import { Role } from '../src/models/Role';
import { Permission } from '../src/models/Permission';
import Customer from '../src/models/Customer';
import Supplier from '../src/models/Supplier';
import Product from '../src/models/Product';
import Inventory from '../src/models/Inventory';
import Project from '../src/models/Project';
import Task from '../src/models/Task';
import Order from '../src/models/Order';
import Attendance from '../src/models/Attendance';
import Leave from '../src/models/Leave';

dotenv.config();

const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/erp-system';

const firstNames = ['James','John','Robert','Michael','William','David','Richard','Joseph','Thomas','Charles','Christopher','Daniel','Matthew','Anthony','Mark','Donald','Steven','Paul','Andrew','Joshua','Kenneth','Kevin','Brian','George','Edward','Ronald','Timothy','Jason','Jeffrey','Ryan','Jacob','Gary','Nicholas','Eric','Jonathan','Stephen','Larry','Justin','Scott','Brandon','Benjamin','Samuel','Raymond','Gregory','Frank','Alexander','Patrick','Jack','Dennis','Jerry','Tyler','Aaron','Jose','Adam','Henry','Nathan','Douglas','Zachary','Peter','Kyle','Walter','Ethan','Jeremy','Harold','Keith','Christian','Roger','Noah','Gerald','Carl','Terry','Sean','Austin','Arthur','Lawrence','Jesse','Dylan','Bryan','Joe','Jordan','Billy','Bruce','Albert','Willie','Gabriel','Logan','Alan','Juan','Ralph','Roy','Eugene','Randy','Vincent','Russell','Elijah','Louis','Bobby','Philip','Johnny'];
const lastNames = ['Smith','Johnson','Williams','Brown','Jones','Garcia','Miller','Davis','Rodriguez','Martinez','Hernandez','Lopez','Gonzalez','Wilson','Anderson','Thomas','Taylor','Moore','Jackson','Martin','Lee','Perez','Thompson','White','Harris','Sanchez','Clark','Ramirez','Lewis','Robinson','Walker','Young','Allen','King','Wright','Scott','Torres','Nguyen','Hill','Flores','Green','Adams','Nelson','Baker','Hall','Rivera','Campbell','Mitchell','Carter','Roberts','Gomez','Phillips','Evans','Turner','Diaz','Parker','Cruz','Edwards','Collins','Reyes','Stewart','Morris','Morales','Murphy','Cook','Rogers','Gutierrez','Ortiz','Morgan','Cooper','Peterson','Bailey','Reed','Kelly','Howard','Ramos','Kim','Cox','Ward','Richardson','Watson','Brooks','Chavez','Wood','James','Bennett','Gray','Mendoza','Ruiz','Hughes','Price','Alvarez','Castillo','Sanders','Patel','Myers','Long','Ross','Foster','Jimenez'];
const cities = ['New York','Los Angeles','Chicago','Houston','Phoenix','Philadelphia','San Antonio','San Diego','Dallas','San Jose','Austin','Jacksonville','Fort Worth','Columbus','Charlotte','San Francisco','Indianapolis','Seattle','Denver','Washington','Boston','El Paso','Nashville','Detroit','Oklahoma City','Portland','Las Vegas','Memphis','Louisville','Baltimore','Milwaukee','Albuquerque','Tucson','Fresno','Sacramento','Kansas City','Long Beach','Mesa','Atlanta','Colorado Springs','Virginia Beach','Raleigh','Omaha','Miami','Oakland','Minneapolis','Tulsa','Wichita','New Orleans','Arlington'];
const states = ['NY','CA','IL','TX','AZ','PA','TX','CA','TX','CA','TX','FL','TX','OH','NC','CA','IN','WA','CO','DC','MA','TX','TN','MI','OK','OR','NV','TN','KY','MD','WI','NM','AZ','CA','CA','MO','CA','AZ','GA','CO','VA','NC','NE','FL','CA','MN','OK','KS','LA','TX'];
const departments = ['Sales','Marketing','IT','Operations','Finance','HR','Customer Service','Product','Engineering','Legal','Administration'];
const positions = ['Manager','Senior Manager','Director','VP','Analyst','Specialist','Coordinator','Associate','Executive','Lead','Consultant','Administrator'];
const skills = ['Leadership','Communication','Project Management','Data Analysis','Sales','Marketing','Programming','Design','Strategy','Operations','Finance','HR Management'];
const productCategories = ['Electronics','Furniture','Office Supplies','Hardware','Software','Accessories','Equipment','Tools','Materials','Components'];
const productNames = ['Wireless Mouse','Keyboard','Monitor','Laptop','Desk','Chair','Printer','Scanner','Headset','Webcam','USB Hub','Cable','Adapter','Stand','Lamp','Organizer','Notebook','Pen','Stapler','Calculator'];
const companyTypes = ['Corp','Inc','LLC','Ltd','Group','Solutions','Enterprises','Industries','Systems','Technologies'];
const streets = ['Main St','Oak Ave','Maple Dr','Pine Rd','Cedar Ln','Elm St','Park Ave','Washington Blvd','Lake Dr','Hill Rd'];

const rand = (arr: any[]) => arr[Math.floor(Math.random() * arr.length)];
const randNum = (min: number, max: number) => Math.floor(Math.random() * (max - min + 1)) + min;

async function clearDatabase() {
  console.log('Clearing database...');
  await Promise.all([
    User.deleteMany({}),
    TeamMember.deleteMany({}),
    Role.deleteMany({}),
    Permission.deleteMany({}),
    Customer.deleteMany({}),
    Supplier.deleteMany({}),
    Product.deleteMany({}),
    Inventory.deleteMany({}),
    Project.deleteMany({}),
    Task.deleteMany({}),
    Order.deleteMany({}),
    Attendance.deleteMany({}),
    Leave.deleteMany({})
  ]);
  console.log('Database cleared!');
}

async function seedPermissions() {
  console.log('Seeding permissions...');
  const permissions = [
    { name: 'view_users', description: 'View users', category: 'User Management' },
    { name: 'create_user', description: 'Create users', category: 'User Management' },
    { name: 'update_user', description: 'Update users', category: 'User Management' },
    { name: 'delete_user', description: 'Delete users', category: 'User Management' },
    { name: 'view_team_members', description: 'View team members', category: 'Team Member Management' },
    { name: 'create_team_member', description: 'Create team members', category: 'Team Member Management' },
    { name: 'update_team_member', description: 'Update team members', category: 'Team Member Management' },
    { name: 'delete_team_member', description: 'Delete team members', category: 'Team Member Management' },
    { name: 'view_attendance', description: 'View attendance', category: 'Attendance Management' },
    { name: 'manage_attendance', description: 'Manage attendance', category: 'Attendance Management' },
    { name: 'view_leave', description: 'View leave', category: 'Leave Management' },
    { name: 'manage_leave', description: 'Manage leave', category: 'Leave Management' },
    { name: 'view_products', description: 'View products', category: 'Product Management' },
    { name: 'create_product', description: 'Create products', category: 'Product Management' },
    { name: 'update_product', description: 'Update products', category: 'Product Management' },
    { name: 'delete_product', description: 'Delete products', category: 'Product Management' },
    { name: 'view_orders', description: 'View orders', category: 'Order Management' },
    { name: 'create_order', description: 'Create orders', category: 'Order Management' },
    { name: 'update_order', description: 'Update orders', category: 'Order Management' },
    { name: 'delete_order', description: 'Delete orders', category: 'Order Management' },
    { name: 'view_inventory', description: 'View inventory', category: 'Inventory Management' },
    { name: 'manage_inventory', description: 'Manage inventory', category: 'Inventory Management' },
    { name: 'view_customers', description: 'View customers', category: 'Customer Management' },
    { name: 'create_customer', description: 'Create customers', category: 'Customer Management' },
    { name: 'update_customer', description: 'Update customers', category: 'Customer Management' },
    { name: 'delete_customer', description: 'Delete customers', category: 'Customer Management' },
    { name: 'view_projects', description: 'View projects', category: 'Project Management' },
    { name: 'create_project', description: 'Create projects', category: 'Project Management' },
    { name: 'update_project', description: 'Update projects', category: 'Project Management' },
    { name: 'delete_project', description: 'Delete projects', category: 'Project Management' },
    { name: 'view_tasks', description: 'View tasks', category: 'Task Management' },
    { name: 'create_task', description: 'Create tasks', category: 'Task Management' },
    { name: 'update_task', description: 'Update tasks', category: 'Task Management' },
    { name: 'delete_task', description: 'Delete tasks', category: 'Task Management' },
    { name: 'view_reports', description: 'View reports', category: 'Reports' },
    { name: 'export_data', description: 'Export data', category: 'Reports' }
  ];
  await Permission.insertMany(permissions);
  console.log(`${permissions.length} permissions created!`);
}

async function seedRoles() {
  console.log('Seeding roles...');
  const roles = [
    { name: 'Sales Manager', description: 'Manage sales, customers, and orders', permissions: ['view_customers','create_customer','update_customer','view_orders','create_order','update_order','view_products','view_reports'], isActive: true },
    { name: 'Inventory Manager', description: 'Manage inventory and products', permissions: ['view_products','create_product','update_product','view_inventory','manage_inventory','view_reports'], isActive: true },
    { name: 'HR Manager', description: 'Manage team members and attendance', permissions: ['view_team_members','create_team_member','update_team_member','delete_team_member','view_attendance','manage_attendance','view_leave','manage_leave','view_reports'], isActive: true },
    { name: 'Project Manager', description: 'Manage projects and tasks', permissions: ['view_projects','create_project','update_project','view_tasks','create_task','update_task','view_team_members','view_reports'], isActive: true }
  ];
  const createdRoles = await Role.insertMany(roles);
  console.log(`${createdRoles.length} roles created!`);
  return createdRoles;
}

async function seedUsers(roles: any[]) {
  console.log('Seeding 150 users...');
  const hashedPassword = await bcrypt.hash('password123', 10);
  const users: any[] = [{ name: 'Root Admin', email: 'root@erp.com', password: hashedPassword, role: 'root', status: 'active' }];
  
  for (let i = 1; i <= 149; i++) {
    users.push({
      name: `${rand(firstNames)} ${rand(lastNames)}`,
      email: `user${i}@erp.com`,
      password: hashedPassword,
      role: 'custom',
      roles: [rand(roles)._id],
      status: i % 10 === 0 ? 'inactive' : 'active'
    });
  }
  
  const createdUsers = await User.insertMany(users);
  console.log(`${createdUsers.length} users created!`);
  return createdUsers;
}

async function seedTeamMembers(users: any[]) {
  console.log('Seeding 150 teamMembers...');
  const teamMembers = [];
  
  for (let i = 0; i < 150; i++) {
    const firstName = rand(firstNames);
    const lastName = rand(lastNames);
    const cityIndex = randNum(0, cities.length - 1);
    const hireYear = randNum(2018, 2024);
    const hireMonth = randNum(1, 12);
    
    teamMembers.push({
      teamMemberId: `TM-${String(i + 1).padStart(4, '0')}`,
      firstName,
      lastName,
      email: users[i] ? users[i].email : `${firstName.toLowerCase()}.${lastName.toLowerCase()}${i}@erp.com`,
      phone: `+1-555-${String(randNum(1000, 9999))}`,
      department: rand(departments),
      position: `${rand(positions)}`,
      salary: randNum(45000, 150000),
      hireDate: new Date(hireYear, hireMonth - 1, randNum(1, 28)),
      status: i % 15 === 0 ? 'inactive' : 'active',
      address: {
        street: `${randNum(100, 9999)} ${rand(streets)}`,
        city: cities[cityIndex],
        state: states[cityIndex],
        zipCode: String(randNum(10000, 99999)),
        country: 'USA'
      },
      emergencyContact: {
        name: `${rand(firstNames)} ${rand(lastNames)}`,
        relationship: rand(['Spouse', 'Parent', 'Sibling', 'Friend']),
        phone: `+1-555-${String(randNum(1000, 9999))}`
      },
      skills: [rand(skills), rand(skills), rand(skills)],
      userId: users[i] ? users[i]._id : undefined
    });
  }
  
  const createdTeamMembers = await TeamMember.insertMany(teamMembers);
  
  for (let i = 10; i < createdTeamMembers.length; i++) {
    if (Math.random() > 0.3) {
      createdTeamMembers[i].manager = createdTeamMembers[randNum(0, 9)]._id;
      await createdTeamMembers[i].save();
    }
  }
  
  console.log(`${createdTeamMembers.length} team members created!`);
  return createdTeamMembers;
}

async function seedCustomers() {
  console.log('Seeding 200 customers...');
  const customers = [];
  
  for (let i = 0; i < 200; i++) {
    const isCompany = i < 120;
    const cityIndex = randNum(0, cities.length - 1);
    const customerType = i < 80 ? 'wholesale' : i < 180 ? 'regular' : 'vip';
    
    customers.push({
      name: isCompany ? `${rand(firstNames)} ${rand(companyTypes)}` : `${rand(firstNames)} ${rand(lastNames)}`,
      email: `customer${i + 1}@${isCompany ? 'company' : 'email'}.com`,
      phone: `+1-555-${String(randNum(1000, 9999))}`,
      address: {
        street: `${randNum(100, 9999)} ${rand(streets)}`,
        city: cities[cityIndex],
        state: states[cityIndex],
        zipCode: String(randNum(10000, 99999)),
        country: 'USA'
      },
      contactPerson: `${rand(firstNames)} ${rand(lastNames)}`,
      customerType,
      taxId: isCompany ? `TAX-${String(i + 1).padStart(5, '0')}` : undefined,
      active: i % 20 !== 0,
      tags: isCompany ? ['B2B', 'Corporate'] : ['Individual'],
      totalOrders: randNum(0, 50),
      totalSpent: randNum(1000, 100000),
      creditLimit: customerType === 'vip' ? 100000 : customerType === 'wholesale' ? 50000 : 5000,
      creditStatus: 'good',
      loyaltyPoints: randNum(0, 5000)
    });
  }
  
  const createdCustomers = await Customer.insertMany(customers);
  console.log(`${createdCustomers.length} customers created!`);
  return createdCustomers;
}

async function seedSuppliers() {
  console.log('Seeding 100 suppliers...');
  const suppliers = [];
  
  for (let i = 0; i < 100; i++) {
    const cityIndex = randNum(0, cities.length - 1);
    suppliers.push({
      name: `${rand(firstNames)} ${rand(companyTypes)}`,
      email: `supplier${i + 1}@company.com`,
      phone: `+1-555-${String(randNum(1000, 9999))}`,
      address: `${randNum(100, 9999)} ${rand(streets)}, ${cities[cityIndex]}, ${states[cityIndex]} ${randNum(10000, 99999)}, USA`,
      contactPerson: `${rand(firstNames)} ${rand(lastNames)}`,
      isActive: i % 10 !== 0
    });
  }
  
  const createdSuppliers = await Supplier.insertMany(suppliers);
  console.log(`${createdSuppliers.length} suppliers created!`);
  return createdSuppliers;
}

async function seedProducts(suppliers: any[], users: any[]) {
  console.log('Seeding 500 products...');
  const products = [];
  const productPrefixes = ['Pro', 'Ultra', 'Premium', 'Elite', 'Smart', 'Digital', 'Advanced', 'Professional', 'Deluxe', 'Standard'];
  const productSuffixes = ['Plus', 'Max', 'Pro', 'Lite', 'XL', 'Mini', 'HD', 'Air', 'Edge', 'Prime'];
  
  for (let i = 0; i < 500; i++) {
    const category = rand(productCategories);
    const baseName = rand(productNames);
    const costPrice = randNum(10, 500);
    const price = costPrice * randNum(15, 30) / 10;
    const hasPrefix = Math.random() > 0.5;
    const hasSuffix = Math.random() > 0.5;
    
    let productName = baseName;
    if (hasPrefix) productName = `${rand(productPrefixes)} ${productName}`;
    if (hasSuffix) productName = `${productName} ${rand(productSuffixes)}`;
    
    products.push({
      name: productName,
      description: `High quality ${baseName.toLowerCase()} for ${category.toLowerCase()} use`,
      sku: `SKU-${category.substring(0, 3).toUpperCase()}-${String(i + 1).padStart(5, '0')}`,
      category,
      price: Math.round(price * 100) / 100,
      costPrice,
      stockQuantity: randNum(0, 500),
      supplier: rand(suppliers)._id,
      weight: randNum(1, 50) / 10,
      dimensions: { length: randNum(5, 100), width: randNum(5, 80), height: randNum(2, 50) },
      barcode: `${randNum(100000000000, 999999999999)}`,
      isActive: i % 20 !== 0,
      createdBy: users[0]._id,
      updatedBy: users[0]._id,
      salesCount: randNum(0, 200),
      totalRevenue: randNum(0, 50000)
    });
  }
  
  const createdProducts = await Product.insertMany(products);
  console.log(`${createdProducts.length} products created!`);
  return createdProducts;
}

async function seedInventory(products: any[]) {
  console.log('Seeding 500 inventory items...');
  const locations = ['Main Warehouse', 'Warehouse A', 'Warehouse B', 'Distribution Center', 'Storage Facility'];
  const inventory = products.map(product => ({
    productId: product._id,
    quantity: product.stockQuantity,
    location: rand(locations),
    minimumStockLevel: randNum(5, 20),
    maximumStockLevel: randNum(200, 1000),
    reorderPoint: randNum(10, 50),
    status: product.stockQuantity > 50 ? 'in-stock' : product.stockQuantity > 0 ? 'low-stock' : 'out-of-stock'
  }));
  
  const createdInventory = await Inventory.insertMany(inventory);
  console.log(`${createdInventory.length} inventory items created!`);
  return createdInventory;
}

async function seedProjects(teamMembers: any[]) {
  console.log('Seeding 150 projects...');
  const projects = [];
  const statuses = ['planning', 'active', 'on-hold', 'completed', 'cancelled'];
  const priorities = ['low', 'medium', 'high', 'critical'];
  const projectTypes = ['Development', 'Implementation', 'Upgrade', 'Migration', 'Integration', 'Optimization', 'Modernization', 'Transformation'];
  const projectAreas = ['System', 'Platform', 'Infrastructure', 'Application', 'Database', 'Network', 'Security', 'Cloud'];
  
  for (let i = 0; i < 150; i++) {
    const startDate = new Date(2023, randNum(0, 11), randNum(1, 28));
    const endDate = new Date(startDate);
    endDate.setMonth(endDate.getMonth() + randNum(2, 12));
    const budget = randNum(20000, 500000);
    const spent = randNum(0, budget);
    
    projects.push({
      name: `${rand(projectAreas)} ${rand(projectTypes)} Project`,
      description: `Strategic initiative for ${rand(productCategories).toLowerCase()} ${rand(projectTypes).toLowerCase()} and implementation`,
      status: rand(statuses),
      priority: rand(priorities),
      startDate,
      endDate,
      budget,
      spentBudget: spent,
      progress: randNum(0, 100),
      manager: rand(teamMembers.slice(0, 20))._id,
      team: [rand(teamMembers)._id, rand(teamMembers)._id, rand(teamMembers)._id],
      client: Math.random() > 0.5 ? 'Internal' : `${rand(firstNames)} ${rand(companyTypes)}`,
      tags: [rand(productCategories), rand(departments)],
      finance: { totalExpenses: spent, totalRevenue: 0, profitLoss: -spent, expenseIds: [], budgetAllocations: [] }
    });
  }
  
  const createdProjects = await Project.insertMany(projects);
  console.log(`${createdProjects.length} projects created!`);
  return createdProjects;
}

async function seedTasks(projects: any[], teamMembers: any[]) {
  console.log('Seeding 800 tasks...');
  const tasks = [];
  const statuses = ['todo', 'in-progress', 'review', 'completed'];
  const priorities = ['low', 'medium', 'high', 'critical'];
  const taskTypes = ['Design', 'Development', 'Testing', 'Documentation', 'Review', 'Planning', 'Implementation', 'Analysis'];
  const taskSubjects = ['UI Component', 'API Endpoint', 'Database Schema', 'User Flow', 'Integration', 'Security Feature', 'Performance', 'Bug Fix'];
  
  for (let i = 0; i < 800; i++) {
    const project = rand(projects);
    const dueDate = new Date(project.startDate);
    dueDate.setDate(dueDate.getDate() + randNum(7, 180));
    const estimatedHours = randNum(4, 120);
    const status = rand(statuses);
    const taskType = rand(taskTypes);
    const subject = rand(taskSubjects);
    
    tasks.push({
      title: `${taskType}: ${subject}`,
      description: `Complete ${taskType.toLowerCase()} for the ${subject.toLowerCase()} component`,
      status,
      priority: rand(priorities),
      project: project._id,
      assignedTo: rand(teamMembers)._id,
      assignedBy: project.manager,
      dueDate,
      estimatedHours,
      actualHours: status === 'completed' ? randNum(estimatedHours - 10, estimatedHours + 20) : randNum(0, estimatedHours),
      tags: [taskType, rand(productCategories)]
    });
  }
  
  const createdTasks = await Task.insertMany(tasks);
  console.log(`${createdTasks.length} tasks created!`);
  return createdTasks;
}

async function seedOrders(customers: any[], products: any[], users: any[]) {
  console.log('Seeding 1000 orders...');
  const paymentMethods = ['credit_card', 'debit_card', 'paypal', 'bank_transfer', 'cash_on_delivery'];
  const statuses = ['pending', 'processing', 'shipped', 'fulfilled', 'completed', 'cancelled'];
  
  for (let i = 0; i < 1000; i++) {
    const customer = rand(customers);
    const numProducts = randNum(1, 5);
    const orderProducts = [];
    let totalAmount = 0;
    
    for (let j = 0; j < numProducts; j++) {
      const product = rand(products);
      const quantity = randNum(1, 20);
      const price = product.price;
      orderProducts.push({ product: product._id, quantity, price });
      totalAmount += price * quantity;
    }
    
    const orderDate = new Date(2023, randNum(0, 11), randNum(1, 28));
    const status = rand(statuses);
    
    const order = new Order({
      customer: customer._id,
      products: orderProducts,
      shippingAddress: customer.address,
      paymentMethod: rand(paymentMethods),
      paymentStatus: status === 'completed' ? 'completed' : status === 'cancelled' ? 'failed' : 'pending',
      totalAmount: Math.round(totalAmount * 100) / 100,
      status,
      fulfillmentStatus: status === 'completed' || status === 'shipped' ? 'fulfilled' : 'unfulfilled',
      fulfillmentDate: status === 'completed' ? orderDate : undefined,
      salesRepId: rand(users.slice(1, 20))._id
    });
    
    await order.save();
    
    if ((i + 1) % 100 === 0) {
      console.log(`  ${i + 1} orders created...`);
    }
  }
  
  const totalOrders = await Order.countDocuments();
  console.log(`${totalOrders} orders created!`);
}

async function seedAttendance(teamMembers: any[]) {
  console.log('Seeding attendance records...');
  const attendance = [];
  const today = new Date();
  
  for (let i = 0; i < 90; i++) {
    const date = new Date(today);
    date.setDate(date.getDate() - i);
    
    if (date.getDay() !== 0 && date.getDay() !== 6) {
      for (const teamMember of teamMembers) {
        if (Math.random() > 0.05) {
          const checkIn = new Date(date);
          checkIn.setHours(8 + randNum(0, 2), randNum(0, 59), 0);
          
          const checkOut = new Date(date);
          checkOut.setHours(17 + randNum(0, 2), randNum(0, 59), 0);
          
          const totalHours = (checkOut.getTime() - checkIn.getTime()) / (1000 * 60 * 60);
          
          attendance.push({
            teamMember: teamMember._id,
            date: new Date(date.setHours(0, 0, 0, 0)),
            checkIn,
            checkOut,
            breakTime: 1,
            totalHours: totalHours - 1,
            status: checkIn.getHours() >= 9 && checkIn.getMinutes() > 15 ? 'late' : 'present'
          });
        }
      }
    }
  }
  
  const createdAttendance = await Attendance.insertMany(attendance);
  console.log(`${createdAttendance.length} attendance records created!`);
  return createdAttendance;
}

async function seedLeaves(teamMembers: any[]) {
  console.log('Seeding 300 leave records...');
  const leaves = [];
  const leaveTypes = ['sick', 'vacation', 'personal', 'maternity', 'paternity', 'emergency'];
  const statuses = ['pending', 'approved', 'rejected', 'cancelled'];
  const reasons = [
    'Medical appointment',
    'Family emergency',
    'Personal matters',
    'Vacation trip',
    'Sick leave',
    'Medical treatment',
    'Family function',
    'Personal work',
    'Health issues',
    'Annual leave'
  ];
  
  for (let i = 0; i < 300; i++) {
    const teamMember = rand(teamMembers);
    const leaveType = rand(leaveTypes);
    const status = rand(statuses);
    
    const startDate = new Date();
    startDate.setDate(startDate.getDate() + randNum(-60, 60));
    
    const totalDays = randNum(1, 10);
    const endDate = new Date(startDate);
    endDate.setDate(endDate.getDate() + totalDays - 1);
    
    const appliedDate = new Date(startDate);
    appliedDate.setDate(appliedDate.getDate() - randNum(1, 7));
    
    leaves.push({
      teamMember: teamMember._id,
      leaveType,
      startDate,
      endDate,
      totalDays,
      reason: rand(reasons),
      status,
      appliedDate,
      approvedBy: status === 'approved' ? rand(teamMembers.slice(0, 10))._id : undefined,
      approvedDate: status === 'approved' ? new Date(appliedDate.getTime() + randNum(1, 3) * 24 * 60 * 60 * 1000) : undefined,
      rejectionReason: status === 'rejected' ? 'Insufficient leave balance or operational requirements' : undefined
    });
  }
  
  const createdLeaves = await Leave.insertMany(leaves);
  console.log(`${createdLeaves.length} leave records created!`);
  return createdLeaves;
}

async function masterSeed() {
  try {
    await mongoose.connect(MONGO_URI);
    console.log('Connected to MongoDB\n');
    
    await clearDatabase();
    
    await seedPermissions();
    const roles = await seedRoles();
    const users = await seedUsers(roles);
    const teamMembers = await seedTeamMembers(users);
    const customers = await seedCustomers();
    const suppliers = await seedSuppliers();
    const products = await seedProducts(suppliers, users);
    await seedInventory(products);
    const projects = await seedProjects(teamMembers);
    await seedTasks(projects, teamMembers);
    await seedOrders(customers, products, users);
    await seedAttendance(teamMembers);
    await seedLeaves(teamMembers);
    
    console.log('\n✅ Master seeding completed successfully!');
    console.log('\n📊 Data Summary:');
    console.log(`Users: ${await User.countDocuments()}`);
    console.log(`Team Members: ${await TeamMember.countDocuments()}`);
    console.log(`Customers: ${await Customer.countDocuments()}`);
    console.log(`Suppliers: ${await Supplier.countDocuments()}`);
    console.log(`Products: ${await Product.countDocuments()}`);
    console.log(`Inventory: ${await Inventory.countDocuments()}`);
    console.log(`Projects: ${await Project.countDocuments()}`);
    console.log(`Tasks: ${await Task.countDocuments()}`);
    console.log(`Orders: ${await Order.countDocuments()}`);
    console.log(`Attendance: ${await Attendance.countDocuments()}`);
    console.log(`Leaves: ${await Leave.countDocuments()}`);
    console.log('\nLogin: root@erp.com / password123');
    console.log('Or any user1-user149@erp.com / password123');
    
    process.exit(0);
  } catch (error) {
    console.error('Error seeding database:', error);
    process.exit(1);
  }
}

masterSeed();
