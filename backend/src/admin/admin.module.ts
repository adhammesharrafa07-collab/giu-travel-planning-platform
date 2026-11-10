import { Module } from '@nestjs/common';

import { UsersModule } from '../users/users.module.js';
import { AuditLogsModule } from '../audit-logs/audit-logs.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { PostsModule } from '../posts/posts.module.js';
import { MongooseModule } from '@nestjs/mongoose';
import {
  ModeratorAssignment,
  ModeratorAssignmentSchema,
} from './schemas/moderator-assignment.schema.js';

import { AdminController } from './admin.controller.js';
import { AdminService } from './admin.service.js';

@Module({
  imports: [
    UsersModule,
    AuditLogsModule,
    NotificationsModule,
    PostsModule,
    MongooseModule.forFeature([
      {
        name: ModeratorAssignment.name,
        schema: ModeratorAssignmentSchema,
      },
    ]),
  ],
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}
