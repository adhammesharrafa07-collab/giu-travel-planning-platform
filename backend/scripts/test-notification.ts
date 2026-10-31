
import 'dotenv/config';
import mongoose from 'mongoose';
import { Notification, NotificationSchema, NotificationType } from '../src/notifications/schemas/notification.schema.js';

async function main() {
  const uri = process.env.MONGODB_URI;

  if (!uri) {
    throw new Error('MONGODB_URI is not configured in .env');
  }

  await mongoose.connect(uri);

  try {
    const NotificationModel = mongoose.model(
      Notification.name,
      NotificationSchema,
    );

    const userId = process.argv[2];

    if (!userId || !mongoose.isValidObjectId(userId)) {
      throw new Error(
        'Pass your test user ID as an argument: npm run test:notification -- YOUR_USER_ID',
      );
    }

    const notification = await NotificationModel.create({
      userId: new mongoose.Types.ObjectId(userId),
      type: NotificationType.GENERAL,
      message: 'Test notification — safe to delete after testing.',
      meta: { test: true },
    });

    console.log('Test notification created:');
    console.log('Notification ID:', notification._id.toString());
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
