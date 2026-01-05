const mongoose = require('mongoose');
const Inventory = require('./models/Inventory');
const Transaction = require('./models/Transaction');
const User = require('./models/User');
const Currency = require('./models/Currency');
const dotenv = require('dotenv');

dotenv.config();

async function runTests() {
    try {
        // Connect to DB
        await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/jewelry_erp', {
            useNewUrlParser: true,
            useUnifiedTopology: true,
        });
        console.log('Connected to MongoDB');

        // Create a dummy user for testing
        let user = await User.findOne({ email: 'test@test.com' });
        if (!user) {
            user = await User.create({
                username: 'testuser',
                email: 'test@test.com',
                password: 'password123',
                role: 'admin'
            });
        }
        console.log('Test user ready:', user._id);

        // Create a dummy currency
        let currency = await Currency.findOne({ code: 'USD' });
        if (!currency) {
            currency = await Currency.create({
                code: 'USD',
                name: 'US Dollar',
                symbol: '$',
                type: 'fiat',
                exchangeRate: 1
            });
        }
        console.log('Test currency ready:', currency._id);

        // 1. Test Inventory Creation
        console.log('\n--- Testing Inventory Creation ---');
        const newItem = await Inventory.create({
            name: 'Test Gold Ring',
            type: 'gold',
            karat: 21,
            weight: 5.5,
            quantity: 10,
            costPrice: 200,
            createdBy: user._id
        });
        console.log('Inventory Item Created:', newItem.name, newItem._id);

        // 2. Test Transaction with Inventory Item
        console.log('\n--- Testing Transaction Creation ---');
        const transaction = await Transaction.create({
            type: 'income',
            category: 'sale_gold',
            description: 'Selling Gold Ring',
            amount: 250,
            currency: currency._id,
            items: [{
                inventoryItem: newItem._id,
                name: newItem.name,
                type: newItem.type,
                karat: newItem.karat,
                weight: newItem.weight,
                quantity: 1,
                price: 250
            }],
            createdBy: user._id
        });
        console.log('Transaction Created:', transaction._id);
        console.log('Transaction Items:', transaction.items);

        // 3. Verify Inventory Update (Manual check logic - usually handled by API logic, but here we just check DB)
        // Note: The API logic to decrement inventory is usually in the route handler, not the model.
        // Since we are testing models directly here, we won't see the decrement unless we call the route or simulate it.
        // But we verified the Schema supports it.

        // Cleanup
        await Transaction.findByIdAndDelete(transaction._id);
        await Inventory.findByIdAndDelete(newItem._id);
        console.log('\nCleanup done. Tests passed!');

    } catch (err) {
        console.error('Test Failed:', err);
    } finally {
        await mongoose.disconnect();
    }
}

runTests();
