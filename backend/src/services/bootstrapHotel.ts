import bcrypt from 'bcryptjs';
import { randomInt } from 'crypto';
import mongoose from 'mongoose';
import Settings from '../models/Settings';
import Category from '../models/Category';
import Table from '../models/Table';

/**
 * Default settings, menu categories and tables for a hotel. Safe to run again ($setOnInsert).
 * withKitchenPin (default true, used at approval): also give the kitchen a PIN. A hotel whose
 * owner already set up before approval (see prepareHotelForSetup) has settings without a PIN;
 * that empty PIN is filled here, so the returned PIN is the one stored.
 */
export const bootstrapNewHotel = async (
  hotelId: string | mongoose.Types.ObjectId,
  hotelData: { hotelName?: string; phone?: string },
  opts: { withKitchenPin?: boolean } = {},
): Promise<{ kitchenPin: string }> => {
  const id = typeof hotelId === 'string' ? new mongoose.Types.ObjectId(hotelId) : hotelId;
  const withKitchenPin = opts.withKitchenPin !== false;

  const rawPin = withKitchenPin ? String(randomInt(1000, 9999)) : '';
  const pinHash = withKitchenPin ? await bcrypt.hash(rawPin, 12) : '';

  await Settings.findOneAndUpdate(
    { hotelId: id },
    {
      $setOnInsert: {
        hotelId: id,
        hotelName: hotelData.hotelName || '',
        phone: hotelData.phone || '',
        ...(withKitchenPin ? { kitchenPin: pinHash } : {}),
        defaultTaxPercent: 5,
        isSetupComplete: true,
      },
    },
    { upsert: true, new: true }
  );
  if (withKitchenPin) {
    await Settings.updateOne({ hotelId: id, kitchenPin: { $in: ['', null] } }, { $set: { kitchenPin: pinHash } });
  }

  const defaultCategories = [
    { name: 'Meals',          icon: 'restaurant',            color: '#FF6B35', sortOrder: 1 },
    { name: 'Biryani',        icon: 'lunch-dining',          color: '#E91E63', sortOrder: 2 },
    { name: 'Starters',       icon: 'local-fire-department', color: '#FF5722', sortOrder: 3 },
    { name: 'Drinks',         icon: 'local-cafe',            color: '#4CAF50', sortOrder: 4 },
    { name: 'Snacks',         icon: 'fastfood',              color: '#FF9800', sortOrder: 5 },
    { name: 'Desserts',       icon: 'cake',                  color: '#9C27B0', sortOrder: 6 },
    { name: 'Juice & Shakes', icon: 'local-bar',             color: '#00BCD4', sortOrder: 7 },
  ];

  for (const cat of defaultCategories) {
    await Category.findOneAndUpdate(
      { hotelId: id, name: cat.name },
      { $setOnInsert: { hotelId: id, ...cat, isActive: true, isDeleted: false } },
      { upsert: true }
    ).catch(() => {});
  }

  for (let i = 1; i <= 5; i++) {
    await Table.findOneAndUpdate(
      { hotelId: id, number: i },
      {
        $setOnInsert: {
          hotelId: id,
          number: i,
          name: `Table ${i}`,
          capacity: 4,
          status: 'available',
          shape: 'square',
          x: 0,
          y: 0,
        },
      },
      { upsert: true }
    ).catch(() => {});
  }

  return { kitchenPin: rawPin };
};

/**
 * Owner signs in before approval to set up (owner, 21 Dec 2026): give them the same default
 * settings, categories and tables, but no kitchen PIN yet — that is made and sent at approval.
 */
export const prepareHotelForSetup = (
  hotelId: string | mongoose.Types.ObjectId,
  hotelData: { hotelName?: string; phone?: string },
): Promise<{ kitchenPin: string }> => bootstrapNewHotel(hotelId, hotelData, { withKitchenPin: false });
