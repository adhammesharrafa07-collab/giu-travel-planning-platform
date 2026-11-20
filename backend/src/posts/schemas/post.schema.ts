
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type PostDocument = HydratedDocument<Post>;

export enum PostStatus {
  DRAFT = 'draft',
  PUBLISHED = 'published',
}

@Schema({ timestamps: true })
export class Post {
  @Prop({
    type: Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  })
  authorId: Types.ObjectId;

  @Prop({
    type: String,
    required: true,
    trim: true,
    maxlength: 200,
  })
  title: string;

  @Prop({
    type: String,
    required: true,
    trim: true,
    maxlength: 10000,
  })
  content: string;

  @Prop({
    type: String,
    enum: Object.values(PostStatus),
    default: PostStatus.DRAFT,
    index: true,
  })
  status: PostStatus;

  @Prop({
    type: [String],
    default: [],
    set: (tags: string[]) =>
      tags.map((tag) => tag.trim().toLowerCase()),
  })
  tags: string[];

  @Prop({
    type: [
      {
        imageUrl: { type: String, required: true },
        publicId: { type: String, default: null },
      },
    ],
    default: [],
  })
  images: {
    _id?: Types.ObjectId;
    imageUrl: string;
    publicId: string | null;
  }[];

  @Prop({ type: Types.ObjectId, ref: 'Itinerary', default: null, index: true })
  itineraryId: Types.ObjectId | null;

  @Prop({
    type: Boolean,
    default: false,
    index: true,
  })
  isHidden: boolean;
}

export const PostSchema = SchemaFactory.createForClass(Post);
