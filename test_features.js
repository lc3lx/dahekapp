const mongoose = require('mongoose');
const Inventory = require('./models/Inventory');
const Transaction = require('./models/Transaction');
const Currency = require('./models/Currency');
const User = require('./models/User');
const dotenv = require('dotenv');

dotenv.config();

async function testFeatures() {
    try {
        await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/jewelry_erp', {
            useNewUrlParser: true,
            useUnifiedTopology: true,
        });
        console.log('Connected to MongoDB');

        // 1. Setup: Create User, Currency, Inventory Item
        const user = await User.findOne({ username: 'admin' });

        // Create USD Currency if not exists
        let usd = await Currency.findOne({ code: 'USD' });
        if (!usd) {
            usd = new Currency({
                code: 'USD',
                name: 'US Dollar',
                symbol: '$',
                type: 'fiat',
                exchangeRate: 1,
                balance: 1000
            });
            await usd.save();
        } else {
            // Reset balance
            usd.balance = 1000;
            await usd.save();
        }
        console.log('Initial USD Balance:', usd.balance);

        // Create Gold Item
        const goldItem = new Inventory({
            name: 'Test Gold Bar',
            type: 'gold',
            weight: 100,
            quantity: 1,
            costPrice: 5000,
            createdBy: user._id
        });
        await goldItem.save();
        console.log('Initial Gold Weight:', goldItem.weight);

        // 2. Test: Create Sale Transaction (Income)
        // Sell 10g of Gold for 600 USD
        const transaction = new Transaction({
            type: 'income',
            category: 'sale_gold',
            description: 'Sold 10g Gold',
            amount: 600,
            currency: usd._id,
            createdBy: user._id,
            items: [{
                inventoryItem: goldItem._id,
                name: goldItem.name,
                type: goldItem.type,
                weight: 10,
                price: 600
            }]
        });

        // We need to simulate the request body structure for the route logic to work if we were calling the route.
        // But here we are testing the logic. Wait, the logic is IN THE ROUTE, not the model.
        // So I should call the API or replicate the logic here to verify it works IF I moved it to model/controller.
        // Since the logic is in the route, I cannot test it directly via model methods unless I move it.
        // However, I can use `axios` or `http` to call my running server.
        // OR I can just trust my code review and manual verification plan.

        // Let's use axios to call the local server to properly test the route logic.
        const axios = require('axios');
        const token = await loginAdmin(); // Helper to get token

        const response = await axios.post('http://localhost:3000/api/transactions', {
            type: 'income',
            category: 'sale_gold',
            description: 'Sold 10g Gold via Test',
            amount: 600,
            currency: usd._id,
            items: [{
                inventoryItem: goldItem._id,
                name: goldItem.name,
                type: goldItem.type,
                weight: 10,
                quantity: 1,
                price: 600
            }]
        }, {
            headers: { 'x-auth-token': token }
        });

        if (response.status === 201) {
            console.log('Transaction created successfully');
        }

        // 3. Verify Updates
        const updatedUsd = await Currency.findById(usd._id);
        console.log('Updated USD Balance:', updatedUsd.balance); // Should be 1600

        const updatedGold = await Inventory.findById(goldItem._id);
        console.log('Updated Gold Weight:', updatedGold.weight); // Should be 90

        // Cleanup
        await Transaction.deleteMany({ description: 'Sold 10g Gold via Test' });
        await Inventory.findByIdAndDelete(goldItem._id);
        // Reset balance
        usd.balance = 1000;
        await usd.save();

    } catch (err) {
        console.error('Test Error:', err.response ? err.response.data : err.message);
    } finally {
        await mongoose.disconnect();
    }
}

async function loginAdmin() {
    const axios = require('axios');
    try {
        const res = await axios.post('http://localhost:3000/api/auth/login', {
            username: 'admin',
            password: 'adminpassword123'
        });
        return res.data.token;
    } catch (e) {
        console.error('Login failed:', e.message);
        process.exit(1);
    }
}

testFeatures();
