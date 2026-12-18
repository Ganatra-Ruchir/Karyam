require('./_guard');
const mongoose = require('mongoose');
require('dotenv').config();

const Supplier = mongoose.model('Supplier', new mongoose.Schema({ name: String, email: String, phone: String, address: String, contactPerson: String }));
const Warehouse = mongoose.model('Warehouse', new mongoose.Schema({ name: String, code: String, address: { street: String, city: String, state: String, zipCode: String, country: String }, capacity: Number, manager: String, phone: String, email: String }));
const Product = mongoose.model('Product', new mongoose.Schema({ name: String, description: String, sku: String, category: String, price: Number, costPrice: Number, stockQuantity: Number, supplier: mongoose.Schema.Types.ObjectId, createdBy: mongoose.Schema.Types.ObjectId, updatedBy: mongoose.Schema.Types.ObjectId }));
const Customer = mongoose.model('Customer', new mongoose.Schema({ name: String, email: String, phone: String, address: { street: String, city: String, state: String, zipCode: String, country: String }, customerType: String }));
const Inventory = mongoose.model('Inventory', new mongoose.Schema({ productId: mongoose.Schema.Types.ObjectId, quantity: Number, location: String }));
const Order = mongoose.model('Order', new mongoose.Schema({ customer: mongoose.Schema.Types.ObjectId, products: [{ product: mongoose.Schema.Types.ObjectId, quantity: Number, price: Number }], totalAmount: Number, status: String, orderNumber: String, shippingAddress: { street: String, city: String, state: String, zipCode: String, country: String }, paymentMethod: String }));

const categories = ['Electronics', 'Furniture', 'Office Supplies', 'Hardware', 'Software', 'Accessories', 'Equipment', 'Materials'];
const statuses = ['pending', 'processing', 'shipped', 'fulfilled', 'completed'];
const customerTypes = ['regular', 'wholesale', 'vip'];
const paymentMethods = ['credit_card', 'debit_card', 'paypal', 'bank_transfer', 'cash_on_delivery'];

async function seed() {
  await mongoose.connect(process.env.MONGO_URI);
  await Promise.all([Supplier, Warehouse, Product, Customer, Inventory, Order].map(m => m.deleteMany({})));

  const suppliers = await Supplier.insertMany(Array.from({ length: 5 }, (_, i) => ({
    name: `Supplier ${i + 1}`, email: `supplier${i + 1}@example.com`, phone: `555-010${i}`, address: `${i + 1}00 Supply St`, contactPerson: `Contact ${i + 1}`
  })));

  const warehouses = await Warehouse.insertMany([
    { name: 'Main', code: 'WH-MAIN', address: { street: '100 Main St', city: 'New York', state: 'NY', zipCode: '10001', country: 'USA' }, capacity: 10000, manager: 'John Doe', phone: '555-1000', email: 'main@warehouse.com' },
    { name: 'West Coast', code: 'WH-WEST', address: { street: '200 West Ave', city: 'Los Angeles', state: 'CA', zipCode: '90001', country: 'USA' }, capacity: 8000, manager: 'Jane Smith', phone: '555-2000', email: 'west@warehouse.com' },
    { name: 'Central', code: 'WH-CENT', address: { street: '300 Central Blvd', city: 'Chicago', state: 'IL', zipCode: '60601', country: 'USA' }, capacity: 7000, manager: 'Bob Johnson', phone: '555-3000', email: 'central@warehouse.com' },
    { name: 'South', code: 'WH-SOUTH', address: { street: '400 South Dr', city: 'Houston', state: 'TX', zipCode: '77001', country: 'USA' }, capacity: 6000, manager: 'Alice Brown', phone: '555-4000', email: 'south@warehouse.com' }
  ]);

  const dummyUserId = new mongoose.Types.ObjectId();
  const products = await Product.insertMany(Array.from({ length: 20 }, (_, i) => ({
    name: `Product ${i + 1}`, description: `Description for Product ${i + 1}`, sku: `SKU-${String(i + 1).padStart(4, '0')}`, category: categories[i % 8], price: Math.floor(Math.random() * 900) + 100, costPrice: Math.floor(Math.random() * 500) + 50, stockQuantity: 0, supplier: suppliers[i % 5]._id, createdBy: dummyUserId, updatedBy: dummyUserId
  })));

  await Inventory.insertMany(products.flatMap(p => warehouses.map(w => ({
    productId: p._id, location: w.name, quantity: Math.floor(Math.random() * 500) + 50
  }))));

  const customers = await Customer.insertMany(Array.from({ length: 25 }, (_, i) => ({
    name: `Customer ${i + 1}`, email: `customer${i + 1}@example.com`, phone: `555-020${i}`, address: { street: `${i + 1}00 Customer St`, city: 'City', state: 'ST', zipCode: '12345', country: 'USA' }, customerType: customerTypes[i % 3]
  })));

  await Order.insertMany(Array.from({ length: 150 }, (_, i) => {
    const numProducts = Math.floor(Math.random() * 4) + 1;
    const orderProducts = Array.from({ length: numProducts }, () => {
      const product = products[Math.floor(Math.random() * products.length)];
      const quantity = Math.floor(Math.random() * 10) + 1;
      return { product: product._id, quantity, price: product.price };
    });
    const customer = customers[i % 25];
    return {
      customer: customer._id,
      products: orderProducts,
      totalAmount: orderProducts.reduce((sum, p) => sum + p.price * p.quantity, 0),
      status: statuses[Math.floor(Math.random() * statuses.length)],
      orderNumber: `ORD-${String(i + 1).padStart(6, '0')}`,
      shippingAddress: customer.address,
      paymentMethod: paymentMethods[Math.floor(Math.random() * paymentMethods.length)]
    };
  }));

  console.log('✅ Seeded: 5 Suppliers, 4 Warehouses, 20 Products, 80 Inventory, 25 Customers, 150 Orders');
  await mongoose.disconnect();
}

seed().catch(console.error);
