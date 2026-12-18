require('./_guard');
const mongoose = require('mongoose');
require('dotenv').config();

// Define Partner schema directly in the seed file
const PartnerSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Name is required'],
      trim: true
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true
    },
    phone: {
      type: String,
      required: [true, 'Phone number is required'],
      trim: true
    },
    address: {
      street: {
        type: String,
        required: [true, 'Street address is required']
      },
      city: {
        type: String,
        required: [true, 'City is required']
      },
      state: {
        type: String,
        required: [true, 'State is required']
      },
      zipCode: {
        type: String,
        required: [true, 'Zip code is required']
      },
      country: {
        type: String,
        required: [true, 'Country is required']
      }
    },
    contactPerson: {
      type: String,
      trim: true
    },
    partnerType: {
      type: String,
      enum: ['regular', 'wholesale', 'vip'],
      default: 'regular'
    },
    taxId: {
      type: String,
      trim: true
    },
    notes: {
      type: String
    },
    active: {
      type: Boolean,
      default: true
    },
    tags: [String],
    lastPurchaseDate: {
      type: Date
    },
    totalOrders: {
      type: Number,
      default: 0
    },
    totalSpent: {
      type: Number,
      default: 0
    },
    creditLimit: {
      type: Number,
      default: 5000
    },
    creditStatus: {
      type: String,
      enum: ['good', 'review', 'hold'],
      default: 'good'
    },
    loyaltyPoints: {
      type: Number,
      default: 0
    }
  },
  {
    timestamps: true
  }
);

const Partner = mongoose.model('Partner', PartnerSchema);

const companyNames = [
  'Acme Corporation', 'Global Tech Solutions', 'Metro Retail Group', 'Pacific Distributors',
  'Eastern Supply Co', 'Northern Wholesale', 'Southern Trading', 'Western Imports',
  'Central Distribution', 'Coastal Enterprises', 'Mountain Traders', 'Valley Partners',
  'Riverside Commerce', 'Lakeside Retail', 'Oceanview Trading', 'Skyline Distributors',
  'Horizon Wholesale', 'Summit Supply', 'Pioneer Partners', 'Legacy Enterprises',
  'Infinity Trading', 'Nexus Distribution', 'Quantum Retail', 'Vertex Wholesale',
  'Apex Commerce', 'Prime Distributors', 'Elite Trading', 'Premier Supply',
  'Superior Partners', 'Excellence Retail', 'Prestige Wholesale', 'Crown Enterprises',
  'Royal Trading', 'Imperial Distribution', 'Majestic Supply', 'Noble Partners',
  'Regal Commerce', 'Dynasty Retail', 'Empire Wholesale', 'Kingdom Trading',
  'Fortress Distribution', 'Castle Supply', 'Palace Partners', 'Tower Enterprises',
  'Bridge Trading', 'Gateway Retail', 'Portal Wholesale', 'Nexus Commerce',
  'Fusion Distribution', 'Unity Supply', 'Alliance Partners'
];

const cities = [
  { city: 'New York', state: 'NY', zipCode: '10001' },
  { city: 'Los Angeles', state: 'CA', zipCode: '90001' },
  { city: 'Chicago', state: 'IL', zipCode: '60601' },
  { city: 'Houston', state: 'TX', zipCode: '77001' },
  { city: 'Phoenix', state: 'AZ', zipCode: '85001' },
  { city: 'Philadelphia', state: 'PA', zipCode: '19101' },
  { city: 'San Antonio', state: 'TX', zipCode: '78201' },
  { city: 'San Diego', state: 'CA', zipCode: '92101' },
  { city: 'Dallas', state: 'TX', zipCode: '75201' },
  { city: 'San Jose', state: 'CA', zipCode: '95101' },
  { city: 'Austin', state: 'TX', zipCode: '73301' },
  { city: 'Jacksonville', state: 'FL', zipCode: '32099' },
  { city: 'San Francisco', state: 'CA', zipCode: '94102' },
  { city: 'Columbus', state: 'OH', zipCode: '43004' },
  { city: 'Indianapolis', state: 'IN', zipCode: '46201' },
  { city: 'Seattle', state: 'WA', zipCode: '98101' },
  { city: 'Denver', state: 'CO', zipCode: '80201' },
  { city: 'Boston', state: 'MA', zipCode: '02101' },
  { city: 'Portland', state: 'OR', zipCode: '97201' },
  { city: 'Miami', state: 'FL', zipCode: '33101' }
];

const firstNames = ['John', 'Sarah', 'Michael', 'Emily', 'Robert', 'Jennifer', 'David', 'Lisa', 'James', 'Mary'];
const lastNames = ['Smith', 'Johnson', 'Brown', 'Davis', 'Wilson', 'Moore', 'Taylor', 'Anderson', 'Thomas', 'Jackson'];

const partnerTypes = ['regular', 'wholesale', 'vip'];
const tags = ['priority', 'tech', 'retail', 'wholesale', 'east-coast', 'west-coast', 'midwest', 'south'];

const generatePartners = () => {
  const partners = [];
  
  for (let i = 0; i < 50; i++) {
    const cityData = cities[i % cities.length];
    const partnerType = partnerTypes[i % partnerTypes.length];
    const firstName = firstNames[i % firstNames.length];
    const lastName = lastNames[Math.floor(i / firstNames.length) % lastNames.length];
    
    let creditLimit;
    switch (partnerType) {
      case 'vip':
        creditLimit = 75000 + Math.floor(Math.random() * 50000);
        break;
      case 'wholesale':
        creditLimit = 40000 + Math.floor(Math.random() * 35000);
        break;
      default:
        creditLimit = 15000 + Math.floor(Math.random() * 20000);
    }
    
    const partnerTags = [partnerType];
    if (Math.random() > 0.5) partnerTags.push(tags[Math.floor(Math.random() * tags.length)]);
    
    partners.push({
      name: companyNames[i],
      email: `contact${i + 1}@${companyNames[i].toLowerCase().replace(/\s+/g, '')}.com`,
      phone: `+1-555-${String(i + 100).padStart(4, '0')}`,
      address: {
        street: `${100 + i * 10} ${['Main', 'Business', 'Commerce', 'Industrial', 'Trade'][i % 5]} ${['St', 'Ave', 'Blvd', 'Way', 'Dr'][i % 5]}`,
        city: cityData.city,
        state: cityData.state,
        zipCode: cityData.zipCode,
        country: 'USA'
      },
      contactPerson: `${firstName} ${lastName}`,
      partnerType: partnerType,
      taxId: `TAX-${String(i + 1).padStart(3, '0')}`,
      active: i < 48,
      tags: partnerTags,
      creditLimit: creditLimit,
      creditStatus: i < 47 ? 'good' : (i === 47 ? 'review' : 'hold'),
      loyaltyPoints: 0
    });
  }
  
  return partners;
};

const partners = generatePartners();

const seedPartners = async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI);
    console.log('Connected to MongoDB');

    await Partner.deleteMany({});
    console.log('Cleared existing partners');

    const createdPartners = await Partner.insertMany(partners);
    console.log(`Successfully seeded ${createdPartners.length} partners`);

    console.log('\nPartner Summary:');
    const summary = createdPartners.reduce((acc, partner) => {
      acc[partner.partnerType] = (acc[partner.partnerType] || 0) + 1;
      return acc;
    }, {});
    console.log('By Type:', summary);
    console.log('Active:', createdPartners.filter(p => p.active).length);
    console.log('Inactive:', createdPartners.filter(p => !p.active).length);

    await mongoose.connection.close();
    console.log('\nDatabase connection closed');
  } catch (error) {
    console.error('Error seeding partners:', error);
    process.exit(1);
  }
};

seedPartners();
