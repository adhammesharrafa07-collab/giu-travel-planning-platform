import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import { ReportsController } from './reports.controller.js';
import { ReportsService } from './reports.service.js';
import { Report, ReportSchema } from './schemas/report.schema.js';
import { RolesGuard } from '../common/guards/roles.guard.js';

import { AuditLogsModule } from '../audit-logs/audit-logs.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { UsersModule } from '../users/users.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { PostsModule } from '../posts/posts.module.js';
import { AdminReportsController } from './admin-reports.controller.js';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: Report.name, schema: ReportSchema }]),
    AuditLogsModule,
    NotificationsModule,
    UsersModule,
    AuthModule,
    PostsModule,
  ],
  controllers: [ReportsController, AdminReportsController],
  providers: [ReportsService, RolesGuard],
  exports: [ReportsService],
})
export class ReportsModule {}
