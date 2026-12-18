const mongoose = require('mongoose');
const dotenv = require('dotenv');
const path = require('path');
const fs = require('fs');

dotenv.config({ path: path.join(__dirname, '../.env') });

// Single source of truth: src/constants/permissions.ts (the same catalog the
// RBAC API serves and the PermissionName type is derived from). This script
// parses it instead of carrying its own copy — the two lists used to drift
// (97 permissions for modules that don't exist, 24 real ones missing).
function loadCatalog() {
  const file = path.join(__dirname, '../src/constants/permissions.ts');
  const source = fs.readFileSync(file, 'utf8');
  const entryRegex = /\{\s*name:\s*'([a-z_]+)',\s*description:\s*'([^']+)',\s*category:\s*'([^']+)'\s*\}/g;
  const permissions = [...source.matchAll(entryRegex)].map(match => ({
    name: match[1],
    description: match[2],
    category: match[3]
  }));

  // Every `name:` in the file must have been parsed. Without this check an entry
  // the regex cannot read — a double-quoted description, say, which is what you
  // get the moment a description contains an apostrophe — is dropped in silence:
  // the permission never reaches the database, and every route guarding on it
  // 403s forever with nothing to show why.
  const declared = [...source.matchAll(/^\s*\{\s*name:\s*'([a-z_]+)'/gm)].map(m => m[1]);
  const parsedNames = new Set(permissions.map(p => p.name));
  const missed = declared.filter(name => !parsedNames.has(name));
  if (missed.length > 0) {
    throw new Error(
      `Could not parse ${missed.length} permission entr${missed.length === 1 ? 'y' : 'ies'} in ` +
      `constants/permissions.ts: ${missed.join(', ')}. Each entry must be a single line of the ` +
      "form { name: 'x', description: 'y', category: 'z' } with single quotes throughout " +
      '(so no apostrophes inside a description). Fix the entry, or the parser, before seeding.'
    );
  }

  if (permissions.length < 200) {
    throw new Error(
      `Parsed only ${permissions.length} permissions from constants/permissions.ts — ` +
      'the file format probably changed; fix the parser before seeding.'
    );
  }
  return permissions;
}

async function seedAllPermissions() {
  try {
    const remoteUri = process.env.MONGO_URI;
    if (!remoteUri) {
      console.error('❌ MONGO_URI env var is required.');
      process.exit(1);
    }

    const catalog = loadCatalog();

    await mongoose.connect(remoteUri);
    console.log('✅ Connected to MongoDB');

    const permissionSchema = new mongoose.Schema({
      name: { type: String, required: true, unique: true, trim: true },
      description: { type: String, trim: true },
      category: { type: String, required: true, trim: true },
      isActive: { type: Boolean, default: true }
    }, { timestamps: true });

    const Permission = mongoose.models.Permission || mongoose.model('Permission', permissionSchema);

    let createdCount = 0;
    let updatedCount = 0;
    let existingCount = 0;

    console.log(`\n📊 Seeding ${catalog.length} permissions from src/constants/permissions.ts...\n`);

    for (const permData of catalog) {
      const existing = await Permission.findOne({ name: permData.name });

      if (!existing) {
        await Permission.create({ ...permData, isActive: true });
        createdCount++;
        console.log(`✨ Created: ${permData.name} (${permData.category})`);
      } else if (
        existing.description !== permData.description ||
        existing.category !== permData.category ||
        existing.isActive !== true
      ) {
        await Permission.findByIdAndUpdate(existing._id, {
          description: permData.description,
          category: permData.category,
          isActive: true
        });
        updatedCount++;
        console.log(`🔄 Updated: ${permData.name}`);
      } else {
        existingCount++;
      }
    }

    // Delete DB permissions that are no longer in the catalog, and strip them
    // from every role and user that still holds them — the catalog in
    // src/constants/permissions.ts is the single source of truth.
    const catalogNames = catalog.map(p => p.name);
    const stale = await Permission.find({ name: { $nin: catalogNames } }).select('name').lean();
    let staleDeleted = 0;
    if (stale.length > 0) {
      const staleNames = stale.map(p => p.name);

      const Role = mongoose.models.Role ||
        mongoose.model('Role', new mongoose.Schema({ permissions: [String] }, { strict: false }));
      const User = mongoose.models.User ||
        mongoose.model('User', new mongoose.Schema({ customPermissions: [String] }, { strict: false }));

      const roleResult = await Role.updateMany(
        { permissions: { $in: staleNames } },
        { $pull: { permissions: { $in: staleNames } } }
      );
      const userResult = await User.updateMany(
        { customPermissions: { $in: staleNames } },
        { $pull: { customPermissions: { $in: staleNames } } }
      );
      const deleteResult = await Permission.deleteMany({ name: { $in: staleNames } });
      staleDeleted = deleteResult.deletedCount;

      console.log(`\n🗑️  Deleted ${staleDeleted} permissions not in the catalog:`);
      staleNames.forEach(n => console.log(`   - ${n}`));
      if (roleResult.modifiedCount > 0) console.log(`   Stripped from ${roleResult.modifiedCount} role(s)`);
      if (userResult.modifiedCount > 0) console.log(`   Stripped from ${userResult.modifiedCount} user(s)`);
    }

    console.log('\n📈 Seeding Summary:');
    console.log(`   ✅ Permissions created: ${createdCount}`);
    console.log(`   🔄 Permissions updated: ${updatedCount}`);
    console.log(`   ℹ️  Permissions already existed: ${existingCount}`);
    console.log(`   🗑️  Stale permissions deleted: ${staleDeleted}`);
    console.log(`   📊 Total catalog permissions: ${catalog.length}\n`);

    const categories = {};
    catalog.forEach(perm => {
      categories[perm.category] = (categories[perm.category] || 0) + 1;
    });

    console.log('📋 Permissions by Category:');
    Object.entries(categories).sort((a, b) => b[1] - a[1]).forEach(([category, count]) => {
      console.log(`   ${category}: ${count}`);
    });

    await mongoose.disconnect();
    console.log('\n✅ Disconnected from MongoDB');
  } catch (error) {
    console.error('❌ Seeding failed:', error);
    process.exit(1);
  }
}

seedAllPermissions();
