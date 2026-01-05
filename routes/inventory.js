const express = require('express');
const router = express.Router();
const { check, validationResult } = require('express-validator');
const Inventory = require('../models/Inventory');
const GlobalInventory = require('../models/GlobalInventory');
const auth = require('../middleware/auth'); // Assuming auth middleware exists

// @route   GET api/inventory
// @desc    Get all inventory items
// @access  Private
router.get('/', auth, async (req, res) => {
    try {
        const items = await Inventory.find().sort({ date: -1 });
        res.json(items);
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
});

// @route   GET api/inventory/:id
// @desc    Get inventory item by ID
// @access  Private
router.get('/:id', auth, async (req, res) => {
    try {
        const item = await Inventory.findById(req.params.id);
        if (!item) {
            return res.status(404).json({ msg: 'Item not found' });
        }
        res.json(item);
    } catch (err) {
        console.error(err.message);
        if (err.kind === 'ObjectId') {
            return res.status(404).json({ msg: 'Item not found' });
        }
        res.status(500).send('Server Error');
    }
});

// @route   POST api/inventory
// @desc    Add new inventory item
// @access  Private
router.post(
    '/',
    [
        auth,
        [
            check('name', 'Name is required').not().isEmpty(),
            check('type', 'Type is required').isIn(['gold', 'silver', 'other']),
            check('weight', 'Weight is required').isNumeric(),
            check('costPrice', 'Cost price is required').isNumeric()
        ]
    ],
    async (req, res) => {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const {
            name,
            type,
            karat,
            weight,
            quantity,
            costPrice,
            sellingPrice,
            image,
            notes,
            status
        } = req.body;

        try {
            const newItem = new Inventory({
                name,
                type,
                karat,
                weight,
                quantity,
                costPrice,
                sellingPrice,
                image,
                notes,
                status,
                createdBy: req.user.id
            });

            const item = await newItem.save();

            // Update GlobalInventory if gold or silver
            if (type === 'gold' || type === 'silver') {
                const totalWeight = (weight || 0) * (quantity || 1);
                
                // Update or create GlobalInventory
                await GlobalInventory.findOneAndUpdate(
                    { type: type },
                    { 
                        $inc: { totalWeight: totalWeight },
                        $set: { lastUpdated: new Date() }
                    },
                    { 
                        upsert: true,
                        new: true
                    }
                );
            }

            res.status(201).json(item);
        } catch (err) {
            console.error('Add inventory error:', err);
            res.status(500).json({ error: err.message || 'Server Error' });
        }
    }
);

// @route   PUT api/inventory/:id
// @desc    Update inventory item
// @access  Private
router.put('/:id', auth, async (req, res) => {
    const {
        name,
        type,
        karat,
        weight,
        quantity,
        costPrice,
        sellingPrice,
        image,
        notes,
        status
    } = req.body;

    // Build item object
    const itemFields = {};
    if (name) itemFields.name = name;
    if (type) itemFields.type = type;
    if (karat) itemFields.karat = karat;
    if (weight) itemFields.weight = weight;
    if (quantity) itemFields.quantity = quantity;
    if (costPrice) itemFields.costPrice = costPrice;
    if (sellingPrice) itemFields.sellingPrice = sellingPrice;
    if (image) itemFields.image = image;
    if (notes) itemFields.notes = notes;
    if (status) itemFields.status = status;

    try {
        let item = await Inventory.findById(req.params.id);

        if (!item) {
            return res.status(404).json({ msg: 'Item not found' });
        }

        // Update
        item = await Inventory.findByIdAndUpdate(
            req.params.id,
            { $set: itemFields },
            { new: true }
        );

        res.json(item);
    } catch (err) {
        console.error(err.message);
        if (err.kind === 'ObjectId') {
            return res.status(404).json({ msg: 'Item not found' });
        }
        res.status(500).send('Server Error');
    }
});

// @route   DELETE api/inventory/:id
// @desc    Delete inventory item
// @access  Private
router.delete('/:id', auth, async (req, res) => {
    try {
        const item = await Inventory.findById(req.params.id);

        if (!item) {
            return res.status(404).json({ msg: 'Item not found' });
        }

        await item.deleteOne();

        res.json({ msg: 'Item removed' });
    } catch (err) {
        console.error(err.message);
        if (err.kind === 'ObjectId') {
            return res.status(404).json({ msg: 'Item not found' });
        }
        res.status(500).send('Server Error');
    }
});

module.exports = router;
