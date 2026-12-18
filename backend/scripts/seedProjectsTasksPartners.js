require('./_guard');
const mongoose = require('mongoose');
const dotenv = require('dotenv');

dotenv.config();

// Define schemas directly
const { Schema } = mongoose;

const PartnerSchema = new Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  phone: { type: String, required: true, trim: true },
  address: {
    street: { type: String, required: true },
    city: { type: String, required: true },
    state: { type: String, required: true },
    zipCode: { type: String, required: true },
    country: { type: String, required: true }
  },
  contactPerson: { type: String, trim: true },
  partnerType: { type: String, enum: ['regular', 'wholesale', 'vip'], default: 'regular' },
  taxId: { type: String, trim: true },
  notes: { type: String },
  active: { type: Boolean, default: true },
  tags: [String],
  lastPurchaseDate: { type: Date },
  totalOrders: { type: Number, default: 0 },
  totalSpent: { type: Number, default: 0 },
  creditLimit: { type: Number, default: 5000 },
  creditStatus: { type: String, enum: ['good', 'review', 'hold'], default: 'good' },
  loyaltyPoints: { type: Number, default: 0 }
}, { timestamps: true });

const TimelineSchema = new Schema({
  entityType: { type: String, enum: ['project', 'task'], required: true },
  entityId: { type: Schema.Types.ObjectId, required: true, refPath: 'entityType' },
  eventType: { type: String, enum: ['created', 'updated', 'status_changed', 'assigned', 'completed', 'deleted', 'comment_added'], required: true },
  title: { type: String, required: true },
  description: { type: String, required: true },
  user: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true },
  metadata: {
    oldValue: Schema.Types.Mixed,
    newValue: Schema.Types.Mixed,
    field: String
  }
}, { timestamps: true });

const ProjectSchema = new Schema({
  name: { type: String, required: true },
  description: { type: String, required: true },
  status: { type: String, enum: ['planning', 'active', 'on-hold', 'completed', 'cancelled'], default: 'planning' },
  priority: { type: String, enum: ['low', 'medium', 'high', 'critical'], default: 'medium' },
  startDate: { type: Date, required: true },
  endDate: { type: Date, required: true },
  budget: { type: Number, required: true, default: 0 },
  spentBudget: { type: Number, default: 0 },
  assignedBudget: { type: Schema.Types.ObjectId, ref: 'Budget' },
  progress: { type: Number, min: 0, max: 100, default: 0 },
  manager: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true },
  team: [{ type: Schema.Types.ObjectId, ref: 'TeamMember' }],
  partner: { type: Schema.Types.ObjectId, ref: 'Partner' },
  collaboratingPartners: [{ type: Schema.Types.ObjectId, ref: 'Partner' }],
  tags: [String],
  actualEndDate: Date,
  feedback: { type: Schema.Types.ObjectId, ref: 'ProjectFeedback' },
  finance: {
    totalExpenses: { type: Number, default: 0 },
    totalRevenue: { type: Number, default: 0 },
    profitLoss: { type: Number, default: 0 },
    expenseIds: [{ type: Schema.Types.ObjectId, ref: 'Expense' }],
    budgetAllocations: [{ type: Schema.Types.ObjectId, ref: 'BudgetAllocation' }],
    budgets: [{ type: Schema.Types.ObjectId, ref: 'Budget' }]
  },
  files: [{
    name: { type: String },
    url: { type: String },
    size: { type: Number },
    type: { type: String },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    uploadedAt: { type: Date, default: Date.now },
    category: { type: String },
    description: { type: String },
    tags: [{ type: String }],
    uploadBatch: { type: String }
  }],
  isArchived: { type: Boolean, default: false }
}, { timestamps: true });

const TaskSchema = new Schema({
  title: { type: String, required: true, trim: true, maxlength: 200 },
  description: { type: String, trim: true, maxlength: 2000, default: '' },
  status: { type: String, enum: ['todo', 'in-progress', 'review', 'feedback', 'completed'], default: 'todo' },
  priority: { type: String, enum: ['low', 'medium', 'high', 'critical'], default: 'medium' },
  category: { type: String, enum: ['Coordination', 'Documentation', 'Execution', 'Planning', 'Monitoring', 'Field Work', 'Communication', 'Procurement', 'Training', 'Research', 'Design', 'Follow up'] },
  project: { type: Schema.Types.ObjectId, ref: 'Project' },
  assignedTo: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  assignedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  taskType: { type: String, enum: ['general', 'project'], default: 'general' },
  dueDate: { type: Date },
  estimatedHours: { type: Number, default: 0, min: 0 },
  actualHours: { type: Number, default: 0, min: 0 },
  tags: [{ type: String, trim: true }],
  attachments: [{
    name: { type: String, required: true },
    url: { type: String, required: true },
    size: { type: Number, required: true },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    uploadedAt: { type: Date, default: Date.now }
  }],
  comments: [{
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    comment: { type: String, required: true, trim: true, maxlength: 1000 },
    createdAt: { type: Date, default: Date.now }
  }],
  checklist: [{
    title: { type: String, required: true, trim: true, maxlength: 300 },
    completed: { type: Boolean, default: false },
    completedAt: { type: Date },
    completedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    order: { type: Number, default: 0 }
  }],
  timerSessions: [{
    startedAt: { type: Date, required: true },
    endedAt: { type: Date },
    durationSeconds: { type: Number },
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true }
  }],
  totalTimerSeconds: { type: Number, default: 0 },
  activeTimerSession: {
    startedAt: { type: Date },
    user: { type: Schema.Types.ObjectId, ref: 'User' }
  },
  parentTask: { type: Schema.Types.ObjectId, ref: 'Task' },
  activityLog: [{
    action: { type: String, required: true },
    description: { type: String, required: true },
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    timestamp: { type: Date, default: Date.now },
    meta: { type: Schema.Types.Mixed }
  }],
  isOverdue: { type: Boolean, default: false },
  completedAt: { type: Date },
  assignedAt: { type: Date, default: Date.now },
  assignDate: { type: Date },
  delays: [{
    status: { type: String, required: true },
    reason: { type: String, required: true },
    timestamp: { type: Date, default: Date.now }
  }],
  feedback: { type: Schema.Types.ObjectId, ref: 'TaskFeedback' },
  isArchived: { type: Boolean, default: false }
}, { timestamps: true });

const TeamMemberSchema = new Schema({
  teamMemberId: { type: String, required: true, unique: true },
  firstName: { type: String, required: true, trim: true },
  lastName: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  phone: { type: String, required: true },
  department: { type: String },
  position: { type: String, required: true },
  salary: { type: Number, required: true, min: 0 },
  salaryType: { type: String, enum: ['annual', 'monthly'], default: 'annual' },
  hireDate: { type: Date, required: true },
  status: { type: String, enum: ['active', 'inactive', 'terminated'], default: 'active' },
  avatarUrl: { type: String, trim: true },
  address: {
    street: String,
    city: String,
    state: String,
    zipCode: String,
    country: String
  },
  emergencyContact: {
    name: String,
    relationship: String,
    phone: String
  },
  skills: [{
    name: { type: String, required: true, trim: true },
    proficiency: { type: String, enum: ['beginner', 'intermediate', 'advanced', 'expert'], required: true },
    _id: false
  }],
  socialProfiles: {
    linkedin: { type: String, trim: true },
    github: { type: String, trim: true },
    twitter: { type: String, trim: true },
    portfolio: { type: String, trim: true }
  },
  documents: [{
    type: { type: String, enum: ['resume', 'certificate', 'id', 'other'], required: true },
    name: { type: String, required: true, trim: true },
    url: { type: String, required: true, trim: true },
    uploadedAt: { type: Date, default: Date.now }
  }],
  manager: { type: Schema.Types.ObjectId, ref: 'TeamMember' },
  userId: { type: Schema.Types.ObjectId, ref: 'User' },
  shift: { type: Schema.Types.ObjectId, ref: 'Shift' }
}, { timestamps: true });

const UserSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 50 },
  email: { type: String, required: true, unique: true, lowercase: true },
  password: { type: String, required: true, minlength: 6, select: false },
  role: { type: Schema.Types.Mixed, default: 'custom' },
  roles: [{ type: Schema.Types.ObjectId, ref: 'Role' }],
  customPermissions: [{ type: String }],
  status: { type: String, enum: ['active', 'inactive', 'pending'], default: 'active' },
  lastLogin: { type: Date }
}, { timestamps: true });

const Partner = mongoose.model('Partner', PartnerSchema);
const Project = mongoose.model('Project', ProjectSchema);
const Task = mongoose.model('Task', TaskSchema);
const TeamMember = mongoose.model('TeamMember', TeamMemberSchema);
const User = mongoose.model('User', UserSchema);
const Timeline = mongoose.model('Timeline', TimelineSchema);

// Helper: Random date within range
const randomDate = (start, end) => {
  return new Date(start.getTime() + Math.random() * (end.getTime() - start.getTime()));
};

// Helper: Random element from array
const randomElement = (arr) => arr[Math.floor(Math.random() * arr.length)];

// Helper: Random number between min and max
const randomInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

// Helper: Random subset of array
const randomSubset = (arr, min, max) => {
  const count = randomInt(min, Math.min(max, arr.length));
  const shuffled = [...arr].sort(() => 0.5 - Math.random());
  return shuffled.slice(0, count);
};

const seedData = async () => {
  try {
    console.log('🌱 Starting comprehensive seeding...\n');
    
    await mongoose.connect(process.env.MONGO_URI);
    console.log('✅ Connected to MongoDB\n');

    // Get existing team members and users
    const teamMembers = await TeamMember.find({ status: 'active' }).limit(50);
    const users = await User.find({ status: 'active' }).limit(50);

    if (teamMembers.length === 0 || users.length === 0) {
      console.log('❌ No team members or users found. Please seed teamMembers/users first.');
      process.exit(1);
    }

    console.log(`📊 Found ${teamMembers.length} teamMembers and ${users.length} users\n`);

    // Clear existing data
    await Partner.deleteMany({});
    await Project.deleteMany({});
    await Task.deleteMany({});
    await Timeline.deleteMany({});
    console.log('🗑️  Cleared existing partners, projects, tasks, and timeline\n');

    // ==================== SEED PARTNERS ====================
    console.log('👥 Seeding Partners...');
    
    const partnerTypes = ['regular', 'wholesale', 'vip'];
    const creditStatuses = ['good', 'review', 'hold'];
    const countries = ['USA', 'UK', 'Canada', 'Germany', 'France', 'India', 'Australia', 'Japan', 'Singapore', 'UAE'];
    const cities = {
      USA: ['New York', 'Los Angeles', 'Chicago', 'Houston', 'Phoenix'],
      UK: ['London', 'Manchester', 'Birmingham', 'Leeds', 'Glasgow'],
      Canada: ['Toronto', 'Vancouver', 'Montreal', 'Calgary', 'Ottawa'],
      Germany: ['Berlin', 'Munich', 'Frankfurt', 'Hamburg', 'Cologne'],
      France: ['Paris', 'Lyon', 'Marseille', 'Toulouse', 'Nice'],
      India: ['Mumbai', 'Delhi', 'Bangalore', 'Hyderabad', 'Chennai'],
      Australia: ['Sydney', 'Melbourne', 'Brisbane', 'Perth', 'Adelaide'],
      Japan: ['Tokyo', 'Osaka', 'Kyoto', 'Yokohama', 'Nagoya'],
      Singapore: ['Singapore'],
      UAE: ['Dubai', 'Abu Dhabi', 'Sharjah']
    };

    const companyPrefixes = ['Tech', 'Global', 'Prime', 'Elite', 'Mega', 'Alpha', 'Beta', 'Quantum', 'Nexus', 'Vertex'];
    const companySuffixes = ['Solutions', 'Industries', 'Enterprises', 'Corporation', 'Group', 'Systems', 'Technologies', 'Partners', 'Ventures', 'Holdings'];

    const partners = [];
    const partnerCount = randomInt(25, 30);

    const threeYearsAgo = new Date();
    threeYearsAgo.setFullYear(threeYearsAgo.getFullYear() - 3);

    for (let i = 0; i < partnerCount; i++) {
      const country = randomElement(countries);
      const city = randomElement(cities[country]);
      const companyName = `${randomElement(companyPrefixes)} ${randomElement(companySuffixes)}`;
      
      partners.push({
        name: companyName,
        email: `contact${i + 1}@${companyName.toLowerCase().replace(' ', '')}.com`,
        phone: `+${randomInt(1, 99)}-${randomInt(100, 999)}-${randomInt(1000, 9999)}`,
        address: {
          street: `${randomInt(1, 999)} ${randomElement(['Main', 'Oak', 'Park', 'Business', 'Commerce'])} Street`,
          city,
          state: randomElement(['State A', 'State B', 'Province C', 'Region D']),
          zipCode: `${randomInt(10000, 99999)}`,
          country
        },
        contactPerson: `${randomElement(['John', 'Jane', 'Michael', 'Sarah', 'David', 'Emily'])} ${randomElement(['Smith', 'Johnson', 'Williams', 'Brown', 'Jones'])}`,
        partnerType: randomElement(partnerTypes),
        taxId: `TAX${randomInt(100000, 999999)}`,
        active: Math.random() > 0.1,
        tags: randomSubset(['manufacturing', 'retail', 'technology', 'finance', 'healthcare', 'logistics'], 1, 3),
        lastPurchaseDate: randomDate(threeYearsAgo, new Date()),
        totalOrders: randomInt(5, 200),
        totalSpent: randomInt(50000, 5000000),
        creditLimit: randomInt(10000, 500000),
        creditStatus: randomElement(creditStatuses),
        loyaltyPoints: randomInt(0, 10000)
      });
    }

    const createdPartners = await Partner.insertMany(partners);
    console.log(`✅ Created ${createdPartners.length} partners\n`);

    // ==================== SEED PROJECTS ====================
    console.log('📁 Seeding Projects...');

    const projectStatuses = ['planning', 'active', 'on-hold', 'completed', 'cancelled'];
    const priorities = ['low', 'medium', 'high', 'critical'];
    const projectNames = [
      'Digital Transformation Initiative', 'Cloud Migration Project', 'AI Integration System',
      'Customer Portal Development', 'Supply Chain Optimization', 'Data Analytics Platform',
      'Mobile App Modernization', 'Security Enhancement Program', 'Infrastructure Upgrade',
      'E-commerce Platform', 'CRM Implementation', 'Warehouse Automation',
      'Business Intelligence Dashboard', 'API Gateway Development', 'Microservices Architecture',
      'Legacy System Migration', 'IoT Integration Project', 'Blockchain Implementation',
      'Machine Learning Pipeline', 'DevOps Transformation', 'Quality Assurance Framework',
      'Compliance Management System', 'Disaster Recovery Setup', 'Network Infrastructure',
      'Database Optimization', 'Performance Monitoring System', 'User Experience Redesign',
      'Payment Gateway Integration', 'Inventory Management System', 'HR Portal Development'
    ];

    const projects = [];
    const projectCount = randomInt(150, 200);

    for (let i = 0; i < projectCount; i++) {
      const startDate = randomDate(threeYearsAgo, new Date());
      const endDate = new Date(startDate);
      endDate.setMonth(endDate.getMonth() + randomInt(1, 18));
      
      const status = randomElement(projectStatuses);
      const budget = randomInt(20000, 2000000);
      const spentBudget = status === 'completed' ? budget * randomInt(85, 105) / 100 : budget * randomInt(10, 90) / 100;
      const progress = status === 'completed' ? 100 : status === 'cancelled' ? randomInt(10, 60) : randomInt(0, 95);

      const hasMultiplePartners = Math.random() > 0.6;
      const projectPartners = hasMultiplePartners 
        ? randomSubset(createdPartners, 2, 4)
        : [randomElement(createdPartners)];

      projects.push({
        name: `${randomElement(projectNames)} ${i + 1}`,
        description: `Strategic project focused on ${randomElement(['improving efficiency', 'reducing costs', 'enhancing customer experience', 'driving innovation', 'scaling operations', 'optimizing processes'])}`,
        status,
        priority: randomElement(priorities),
        startDate,
        endDate,
        budget,
        spentBudget,
        progress,
        manager: randomElement(team members)._id,
        team: randomSubset(team members, 2, 8).map(e => e._id),
        partner: projectPartners[0]._id,
        collaboratingPartners: projectPartners.slice(1).map(p => p._id),
        tags: randomSubset(['urgent', 'strategic', 'innovation', 'cost-saving', 'revenue-generating', 'compliance', 'customer-facing'], 1, 4),
        actualEndDate: status === 'completed' ? randomDate(endDate, new Date()) : undefined,
        finance: {
          totalExpenses: spentBudget,
          totalRevenue: status === 'completed' ? spentBudget * randomInt(110, 150) / 100 : 0,
          profitLoss: 0,
          expenseIds: [],
          budgetAllocations: [],
          budgets: []
        },
        isArchived: status === 'cancelled' && Math.random() > 0.5
      });
    }

    const createdProjects = await Project.insertMany(projects);
    console.log(`✅ Created ${createdProjects.length} projects\n`);

    // ==================== SEED PROJECT TIMELINES ====================
    console.log('📅 Seeding Project Timelines...');
    
    const projectTimelines = [];
    for (const project of createdProjects) {
      const manager = randomElement(team members);
      
      // Created event
      projectTimelines.push({
        entityType: 'project',
        entityId: project._id,
        eventType: 'created',
        title: 'Project Created',
        description: `Project "${project.name}" was created`,
        user: manager._id,
        createdAt: project.startDate
      });

      // Status change events for completed/cancelled projects
      if (project.status === 'completed' || project.status === 'cancelled') {
        const statusChangeDate = project.actualEndDate || randomDate(project.startDate, new Date());
        projectTimelines.push({
          entityType: 'project',
          entityId: project._id,
          eventType: 'status_changed',
          title: 'Status Updated',
          description: `Project status changed to "${project.status}"`,
          user: manager._id,
          metadata: {
            field: 'status',
            oldValue: 'active',
            newValue: project.status
          },
          createdAt: statusChangeDate
        });
      }

      // Random update events
      const updateCount = randomInt(1, 3);
      for (let i = 0; i < updateCount; i++) {
        projectTimelines.push({
          entityType: 'project',
          entityId: project._id,
          eventType: 'updated',
          title: 'Project Updated',
          description: `Project "${project.name}" was updated`,
          user: randomElement(team members)._id,
          createdAt: randomDate(project.startDate, new Date())
        });
      }
    }

    await Timeline.insertMany(projectTimelines);
    console.log(`✅ Created ${projectTimelines.length} project timeline events\n`);

    // ==================== SEED TASKS ====================
    console.log('📋 Seeding Tasks...');

    const taskStatuses = ['todo', 'in-progress', 'review', 'feedback', 'completed'];
    const taskCategories = ['Coordination', 'Documentation', 'Execution', 'Planning', 'Monitoring', 'Field Work', 'Communication', 'Procurement', 'Training', 'Research', 'Design', 'Follow up'];
    const taskTitles = [
      'Requirements gathering', 'Design mockups', 'Database schema design', 'API development',
      'Frontend implementation', 'Backend integration', 'Testing and QA', 'Code review',
      'Documentation update', 'Deployment preparation', 'Security audit', 'Performance optimization',
      'User training', 'Stakeholder meeting', 'Progress report', 'Budget review',
      'Risk assessment', 'Vendor coordination', 'System configuration', 'Data migration',
      'Integration testing', 'User acceptance testing', 'Bug fixing', 'Feature enhancement',
      'Technical documentation', 'Client presentation', 'Team coordination', 'Resource allocation',
      'Quality assurance', 'Compliance check', 'Infrastructure setup', 'Monitoring setup'
    ];

    const tasks = [];
    const tasksPerProject = randomInt(8, 15);

    for (const project of createdProjects) {
      const projectTaskCount = tasksPerProject;
      
      for (let i = 0; i < projectTaskCount; i++) {
        const assignedDate = randomDate(project.startDate, new Date());
        const dueDate = randomDate(assignedDate, project.endDate);
        const status = randomElement(taskStatuses);
        const estimatedHours = randomInt(4, 80);
        const actualHours = status === 'completed' ? estimatedHours * randomInt(80, 130) / 100 : estimatedHours * randomInt(0, 70) / 100;

        tasks.push({
          title: `${randomElement(taskTitles)} - ${project.name.split(' ')[0]}`,
          description: `Task related to ${project.name} focusing on ${randomElement(['implementation', 'analysis', 'coordination', 'execution', 'review'])}`,
          status,
          priority: randomElement(priorities),
          category: randomElement(taskCategories),
          project: project._id,
          assignedTo: randomElement(users)._id,
          assignedBy: randomElement(users)._id,
          taskType: 'project',
          dueDate,
          estimatedHours,
          actualHours,
          tags: randomSubset(['backend', 'frontend', 'database', 'api', 'ui', 'testing', 'deployment', 'documentation'], 1, 3),
          assignedAt: assignedDate,
          assignDate: assignedDate,
          completedAt: status === 'completed' ? randomDate(assignedDate, dueDate) : undefined,
          isOverdue: status !== 'completed' && dueDate < new Date(),
          checklist: [],
          timerSessions: [],
          totalTimerSeconds: 0,
          activityLog: [],
          delays: [],
          isArchived: false
        });
      }
    }

    const createdTasks = await Task.insertMany(tasks);
    console.log(`✅ Created ${createdTasks.length} tasks\n`);

    // ==================== SEED TASK TIMELINES ====================
    console.log('📅 Seeding Task Timelines...');
    
    const taskTimelines = [];
    for (const task of createdTasks) {
      const assignedBy = randomElement(users);
      
      // Created event
      taskTimelines.push({
        entityType: 'task',
        entityId: task._id,
        eventType: 'created',
        title: 'Task Created',
        description: `Task "${task.title}" was created`,
        user: assignedBy._id,
        createdAt: task.assignedAt
      });

      // Assigned event
      taskTimelines.push({
        entityType: 'task',
        entityId: task._id,
        eventType: 'assigned',
        title: 'Task Assigned',
        description: `Task assigned to team member`,
        user: assignedBy._id,
        createdAt: task.assignedAt
      });

      // Status change events
      if (task.status !== 'todo') {
        const statusDate = task.status === 'completed' && task.completedAt 
          ? task.completedAt 
          : randomDate(task.assignedAt, task.dueDate || new Date());
        
        taskTimelines.push({
          entityType: 'task',
          entityId: task._id,
          eventType: task.status === 'completed' ? 'completed' : 'status_changed',
          title: task.status === 'completed' ? 'Task Completed' : 'Status Updated',
          description: `Task status changed to "${task.status}"`,
          user: randomElement(users)._id,
          metadata: {
            field: 'status',
            oldValue: 'todo',
            newValue: task.status
          },
          createdAt: statusDate
        });
      }
    }

    await Timeline.insertMany(taskTimelines);
    console.log(`✅ Created ${taskTimelines.length} task timeline events\n`);

    // ==================== SUMMARY ====================
    console.log('📊 SEEDING SUMMARY');
    console.log('═'.repeat(50));
    console.log(`Partners:         ${createdPartners.length}`);
    console.log(`Projects:         ${createdProjects.length}`);
    console.log(`Tasks:            ${createdTasks.length}`);
    console.log(`Timeline Events:  ${projectTimelines.length + taskTimelines.length}`);
    console.log('═'.repeat(50));
    console.log('\n🎉 Comprehensive seeding completed successfully!');

  } catch (error) {
    console.error('❌ Error during seeding:', error);
  } finally {
    await mongoose.disconnect();
    console.log('\n👋 Disconnected from MongoDB');
  }
};

seedData();
