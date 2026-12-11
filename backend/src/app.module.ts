import { JwtModule } from '@nestjs/jwt';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { setServers } from 'node:dns';

import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';

import { AuthModule } from './auth/auth.module.js';
import { UsersModule } from './users/users.module.js';
import { AuditLogsModule } from './audit-logs/audit-logs.module.js';
import { AdminModule } from './admin/admin.module.js';
import { AirlinesModule } from './airlines/airlines.module.js';
import { FlightsModule } from './flights/flights.module.js';
import { AirportsModule } from './airports/airports.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { PostsModule } from './posts/posts.module.js';
import { CloudinaryModule } from './cloudinary/cloudinary.module.js';
import { FlightBookingsModule } from './flight-bookings/flight-bookings.module.js';
import { PaymentsModule } from './payments/payments.module.js';
import { RefundsModule } from './refunds/refunds.module.js';
import { UploadsModule } from './uploads/uploads.module.js';
import { HotelsModule } from './hotels/hotels.module.js';
import { ItinerariesModule } from './itineraries/itineraries.module.js';
import { HotelBookingsModule } from './hotel-bookings/hotel-bookings.module.js';
import { ReviewsModule } from './reviews/reviews.module.js';

@Module({
  imports: [
    // Load environment variables from backend/.env
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: process.env.NODE_ENV === 'test',
    }),

    // Configure JWT authentication
    JwtModule.registerAsync({
      global: true,
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        secret: configService.getOrThrow<string>('JWT_SECRET'),
        signOptions: { expiresIn: '1d' },
      }),
    }),

    // Connect to MongoDB Atlas
    MongooseModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const dnsServers = configService
          .get<string>('MONGODB_DNS_SERVERS')
          ?.split(',')
          .map((server) => server.trim())
          .filter(Boolean);
        if (dnsServers?.length) setServers(dnsServers);

        return {
          uri: configService.getOrThrow<string>('MONGODB_URI'),
          ...(process.env.ISOLATED_SMOKE_RUN === 'true' ? { autoIndex: false, autoCreate: false } : {}),
          connectionFactory: (connection) => {
            connection.on('connected', () => {
              console.log('Successfully connected to MongoDB Atlas');
            });

            connection.on('error', (error: Error) => {
              console.error('MongoDB connection error:', error.message);
            });

            connection.on('disconnected', () => {
              console.log('MongoDB disconnected');
            });

            return connection;
          },
        };
      },
    }),

    AuthModule,
    UsersModule,
    AuditLogsModule,
    AdminModule,
    AirlinesModule,
    FlightsModule,
    AirportsModule,
    NotificationsModule,
    ReportsModule,
    PostsModule,
    CloudinaryModule,
    UploadsModule,
    FlightBookingsModule,
    PaymentsModule,
    RefundsModule,
    HotelsModule,
    ItinerariesModule,
    HotelBookingsModule,
    ReviewsModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
