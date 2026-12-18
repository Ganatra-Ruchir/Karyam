require('./_guard');
const mongoose = require('mongoose');
const dotenv = require('dotenv');
const bcrypt = require('bcryptjs');
const path = require('path');

dotenv.config({ path: path.join(__dirname, '../.env') });

// Define schemas
const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true },
    password: { type: String, required: true },
    role: { type: mongoose.Schema.Types.Mixed, default: 'custom' },
    teamMemberId: { type: mongoose.Schema.Types.ObjectId, ref: 'TeamMember' },
    status: { type: String, enum: ['active', 'inactive', 'pending'], default: 'active' },
    lastLogin: { type: Date }
  },
  { timestamps: true }
);

const teamMemberSchema = new mongoose.Schema(
  {
    teamMemberId: { type: String, required: true, unique: true },
    firstName: { type: String, required: true },
    lastName: { type: String, required: true },
    email: { type: String, required: true, unique: true },
    phone: { type: String },
    department: { type: String, required: true },
    position: { type: String, required: true },
    dateOfJoining: { type: Date, default: Date.now },
    serviceType: { type: String, enum: ['full-time', 'part-time', 'contract', 'intern'], default: 'full-time' },
    status: { type: String, enum: ['active', 'inactive', 'on-leave', 'terminated'], default: 'active' },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
  },
  { timestamps: true }
);

const User = mongoose.model('User', userSchema);
const TeamMember = mongoose.model('TeamMember', teamMemberSchema);

// Data arrays
const firstNames = ['James','John','Robert','Michael','William','David','Richard','Joseph','Thomas','Charles','Christopher','Daniel','Matthew','Anthony','Mark','Donald','Steven','Paul','Andrew','Joshua','Kenneth','Kevin','Brian','George','Edward','Ronald','Timothy','Jason','Jeffrey','Ryan','Jacob','Gary','Nicholas','Eric','Jonathan','Stephen','Larry','Justin','Scott','Brandon','Benjamin','Samuel','Raymond','Gregory','Frank','Alexander','Patrick','Jack','Dennis','Jerry','Tyler','Aaron','Jose','Adam','Henry','Nathan','Douglas','Zachary','Peter','Kyle','Walter','Ethan','Jeremy','Harold'];
const lastNames = ['Smith','Johnson','Williams','Brown','Jones','Garcia','Miller','Davis','Rodriguez','Martinez','Hernandez','Lopez','Gonzalez','Wilson','Anderson','Thomas','Taylor','Moore','Jackson','Martin','Lee','Perez','Thompson','White','Harris','Sanchez','Clark','Ramirez','Lewis','Robinson','Walker','Young','Allen','King','Wright','Scott','Torres','Nguyen','Hill','Flores','Green','Adams','Nelson','Baker','Hall','Rivera','Campbell','Mitchell','Carter','Roberts'];
const departments = ['Sales','Marketing','IT','Operations','Finance','HR','Customer Service','Product','Engineering','Legal','Administration'];
const positions = ['Manager','Senior Manager','Director','VP','Analyst','Specialist','Coordinator','Associate','Executive','Lead','Consultant','Administrator'];

const rand = (arr) => arr[Math.floor(Math.random() * arr.length)];
const randNum = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

async function seed100TeamMembers() {
  try {
    console.log('🔌 Connecting to MongoDB...');
    await mongoose.connect(process.env.MONGO_URI);
    console.log('✅ Connected to MongoDB\n');

    console.log('👥 Creating 100 teamMembers with user accounts...\n');

    const hashedPassword = await bcrypt.hash('101010', 10);
    
    for (let i = 1; i <= 100; i++) {
      const firstName = rand(firstNames);
      const lastName = rand(lastNames);
      const email = `teamMember${i}@caa.ca`;
      const empId = `TM-${String(i).padStart(4, '0')}`;

      // Create User first
      const user = await User.create({
        name: `${firstName} ${lastName}`,
        email: email,
        password: hashedPassword,
        role: 'custom',
        status: 'active'
      });

      // Create Team Member
      const teamMember = await TeamMember.create({
        teamMemberId: empId,
        firstName: firstName,
        lastName: lastName,
        email: email,
        phone: `+1-555-${String(randNum(1000, 9999))}`,
        department: rand(departments),
        position: rand(positions),
        dateOfJoining: new Date(randNum(2020, 2024), randNum(0, 11), randNum(1, 28)),
        serviceType: 'full-time',
        status: 'active',
        userId: user._id
      });

      // Link User back to Team Member
      user.teamMemberId = teamMember._id;
      await user.save();

      if (i % 10 === 0) {
        console.log(`   ✅ Created ${i} teamMembers...`);
      }
    }

    console.log('\n✅ 100 TEAM_MEMBERS CREATED!\n');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('📊 Summary:');
    console.log(`   Users: ${await User.countDocuments()}`);
    console.log(`   Team Members: ${await TeamMember.countDocuments()}`);
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('📧 Login Credentials:');
    console.log('   Email: teamMember1@caa.ca to teamMember100@caa.ca');
    console.log('   Password: 101010');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

    await mongoose.disconnect();
    console.log('✅ Disconnected from MongoDB\n');

    process.exit(0);
  } catch (error) {
    console.error('❌ Error:', error);
    process.exit(1);
  }
}

seed100TeamMembers();
