require('./_guard');
require('dotenv').config();
const mongoose = require('mongoose');
const path = require('path');

const modelsPath = path.join(__dirname, '../dist/models');
const User = require(path.join(modelsPath, 'User')).default;
const Customer = require(path.join(modelsPath, 'Customer')).default;
const Supplier = require(path.join(modelsPath, 'Supplier')).default;
const Product = require(path.join(modelsPath, 'Product')).default;
const Warehouse = require(path.join(modelsPath, 'Warehouse')).default;
const Inventory = require(path.join(modelsPath, 'Inventory')).default;
const Order = require(path.join(modelsPath, 'Order')).default;

mongoose.connect(process.env.MONGO_URI || 'mongodb://localhost:27017/erp-system');

const categories = ['Electronics', 'Furniture', 'Clothing', 'Food', 'Books', 'Toys', 'Sports', 'Beauty'];
const cities = ['New York', 'Los Angeles', 'Chicago', 'Houston', 'Phoenix', 'Philadelphia', 'San Antonio', 'San Diego'];
const states = ['NY', 'CA', 'IL', 'TX', 'AZ', 'PA', 'TX', 'CA'];
const paymentMethods = ['credit_card', 'debit_card', 'paypal', 'bank_transfer', 'cash_on_delivery'];
const orderStatuses = ['pending', 'processing', 'shipped', 'fulfilled', 'completed'];

const seedData = async () => {
  try {
    console.log('Starting comprehensive data seeding...');

    await Customer.deleteMany({});
    await Supplier.deleteMany({});
    await Product.deleteMany({});
    await Warehouse.deleteMany({});
    await Inventory.deleteMany({});
    await Order.deleteMany({});

    const adminUser = await User.findOne({ role: 'ROOT' }) || await User.findOne().sort({ createdAt: 1 });
    if (!adminUser) throw new Error('No user found');

    // Create 5 Suppliers
    const suppliers = [];
    for (let i = 1; i <= 5; i++) {
      suppliers.push({
        name: `Supplier ${i} Corp`,
        email: `supplier${i}@company.com`,
        phone: `+1-555-${1000 + i}`,
        address: `${100 + i} Supplier St, ${cities[i % cities.length]}, ${states[i % states.length]} 1000${i}`,
        contactPerson: `Contact Person ${i}`,
        isActive: true
      });
    }
    const createdSuppliers = await Supplier.insertMany(suppliers);
    console.log(`✅ Created ${createdSuppliers.length} suppliers`);

    // Create 20 Products
    const products = [];
    for (let i = 1; i <= 20; i++) {
      const supplier = createdSuppliers[i % createdSuppliers.length];
      products.push({
        name: `Product ${i}`,
        description: `High quality ${categories[i % categories.length].toLowerCase()} product`,
        sku: `SKU-${String(i).padStart(5, '0')}`,
        category: categories[i % categories.length],
        price: Math.floor(Math.random() * 500) + 50,
        costPrice: Math.floor(Math.random() * 300) + 20,
        stockQuantity: Math.floor(Math.random() * 500) + 100,
        supplier: supplier._id,
        weight: Math.random() * 10 + 0.5,
        barcode: `BAR${String(i).padStart(10, '0')}`,
        isActive: true,
        createdBy: adminUser._id,
        updatedBy: adminUser._id,
        salesCount: Math.floor(Math.random() * 100),
        totalRevenue: Math.floor(Math.random() * 50000)
      });
    }
    const createdProducts = await Product.insertMany(products);
    console.log(`✅ Created ${createdProducts.length} products`);

    // Create 4 Warehouses
    const warehouses = [
      { name: 'Main Warehouse', code: 'WH-MAIN', city: 'New York', state: 'NY', manager: 'John Smith' },
      { name: 'West Coast Hub', code: 'WH-WEST', city: 'Los Angeles', state: 'CA', manager: 'Sarah Johnson' },
      { name: 'Central Distribution', code: 'WH-CENT', city: 'Chicago', state: 'IL', manager: 'Mike Davis' },
      { name: 'South Facility', code: 'WH-SOUTH', city: 'Houston', state: 'TX', manager: 'Emily Brown' }
    ];
    const createdWarehouses = [];
    for (const wh of warehouses) {
      createdWarehouses.push({
        name: wh.name,
        code: wh.code,
        address: {
          street: `${Math.floor(Math.random() * 9000) + 1000} Warehouse Blvd`,
          city: wh.city,
          state: wh.state,
          zipCode: `${Math.floor(Math.random() * 90000) + 10000}`,
          country: 'USA'
        },
        capacity: Math.floor(Math.random() * 50000) + 10000,
        manager: wh.manager,
        phone: `+1-555-${Math.floor(Math.random() * 9000) + 1000}`,
        email: `${wh.code.toLowerCase()}@warehouse.com`,
        isActive: true
      });
    }
    const insertedWarehouses = await mongoose.model('Warehouse').insertMany(createdWarehouses);
    console.log(`✅ Created ${insertedWarehouses.length} warehouses`);

    // Create Inventory for each product in each warehouse
    const inventories = [];
    for (const product of createdProducts) {
      for (const warehouse of insertedWarehouses) {
        inventories.push({
          productId: product._id,
          quantity: Math.floor(Math.random() * 200) + 50,
          location: warehouse.code,
          minimumStockLevel: 10,
          maximumStockLevel: 500,
          reorderPoint: 20,
          status: 'in-stock'
        });
      }
    }
    await Inventory.insertMany(inventories);
    console.log(`✅ Created ${inventories.length} inventory records`);

    // Create 25 Customers
    const customers = [];
    const customerTypes = ['regular', 'wholesale', 'vip'];
    for (let i = 1; i <= 25; i++) {
      customers.push({
        name: `Customer ${i}`,
        email: `customer${i}@email.com`,
        phone: `+1-555-${2000 + i}`,
        address: {
          street: `${100 + i} Customer Ave`,
          city: cities[i % cities.length],
          state: states[i % states.length],
          zipCode: `${10000 + i}`,
          country: 'USA'
        },
        contactPerson: `Contact ${i}`,
        customerType: customerTypes[i % customerTypes.length],
        active: true,
        totalOrders: 0,
        totalSpent: 0,
        loyaltyPoints: Math.floor(Math.random() * 1000)
      });
    }
    const createdCustomers = await Customer.insertMany(customers);
    console.log(`✅ Created ${createdCustomers.length} customers`);

    // Create 150 Orders
    const orders = [];
    for (let i = 1; i <= 150; i++) {
      const customer = createdCustomers[i % createdCustomers.length];
      const numProducts = Math.floor(Math.random() * 4) + 1;
      const orderProducts = [];
      let totalAmount = 0;

      for (let j = 0; j < numProducts; j++) {
        const product = createdProducts[Math.floor(Math.random() * createdProducts.length)];
        const quantity = Math.floor(Math.random() * 5) + 1;
        const price = product.price;
        orderProducts.push({
          product: product._id,
          quantity,
          price
        });
        totalAmount += price * quantity;
      }

      orders.push({
        customer: customer._id,
        products: orderProducts,
        shippingAddress: customer.address,
        paymentMethod: paymentMethods[Math.floor(Math.random() * paymentMethods.length)],
        paymentStatus: Math.random() > 0.2 ? 'completed' : 'pending',
        totalAmount,
        status: orderStatuses[Math.floor(Math.random() * orderStatuses.length)],
        fulfillmentStatus: Math.random() > 0.3 ? 'fulfilled' : 'unfulfilled',
        salesRepId: adminUser._id
      });
    }
    const createdOrders = await Order.insertMany(orders);
    console.log(`✅ Created ${createdOrders.length} orders`);

    console.log('\n✅ Comprehensive data seeding completed successfully!');
    console.log(`   - ${createdSuppliers.length} Suppliers`);
    console.log(`   - ${createdProducts.length} Products`);
    console.log(`   - ${insertedWarehouses.length} Warehouses`);
    console.log(`   - ${inventories.length} Inventory Records`);
    console.log(`   - ${createdCustomers.length} Customers`);
    console.log(`   - ${createdOrders.length} Orders`);

    process.exit(0);
  } catch (error) {
    console.error('❌ Error seeding data:', error);
    process.exit(1);
  }
};

seedData();
