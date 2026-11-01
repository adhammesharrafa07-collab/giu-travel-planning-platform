import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { User, UserDocument, UserStatus } from './schemas/user.schema.js';

@Injectable()
export class UsersService {
  constructor(
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
  ) {}

  async create(userData: Partial<User>): Promise<UserDocument> {
    const existingUser = await this.userModel
      .findOne({ email: userData.email })
      .exec();

    if (existingUser) {
      throw new ConflictException('Email is already registered');
    }

    const user = new this.userModel(userData);
    return user.save();
  }

  async findByEmail(email: string): Promise<UserDocument | null> {
    return this.userModel
      .findOne({ email: email.toLowerCase().trim() })
      .select('+password')
      .exec();
  }

  async findById(id: string): Promise<UserDocument | null> {
    return this.userModel.findById(id).exec();
  }

  async findAll(): Promise<UserDocument[]> {
    return this.userModel.find().select('-password').exec();
  }
  async updateProfile(id: string, updates: { name?: string; email?: string }) {
    const user = await this.userModel.findById(id).exec();

    if (!user) {
      throw new NotFoundException('User not found');
    }

    if (updates.email !== undefined) {
      const email = updates.email.toLowerCase().trim();

      const existingUser = await this.userModel
        .findOne({ email, _id: { $ne: id } })
        .exec();

      if (existingUser) {
        throw new ConflictException('Email is already registered');
      }

      user.email = email;
    }

    if (updates.name !== undefined) {
      user.name = updates.name.trim();
    }

    await user.save();

    const userObject = user.toObject();
    const { password, ...safeUser } = userObject;

    return safeUser;
  }

  async setStatus(id: string, status: UserStatus): Promise<UserDocument> {
    const user = await this.userModel
      .findByIdAndUpdate(id, { status }, { new: true, runValidators: true })
      .select('-password')
      .exec();

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return user;
  }

  async updatePassword(id: string, hashedPassword: string): Promise<void> {
    const user = await this.userModel
      .findByIdAndUpdate(
        id,
        { password: hashedPassword },
        { runValidators: true },
      )
      .exec();

    if (!user) {
      throw new NotFoundException('User not found');
    }
  }

  async deleteById(id: string): Promise<void> {
    await this.userModel.findByIdAndDelete(id).exec();
  }
}
