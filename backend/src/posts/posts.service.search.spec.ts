import { PostsService } from './posts.service.js';
import { PostStatus } from './schemas/post.schema.js';
import { UserStatus } from '../users/schemas/user.schema.js';

describe('PostsService public keyword search', () => {
  it('searches title, tags and active or suspended author names, then sorts by interactions', async () => {
    const authorId = '507f1f77bcf86cd799439011';
    const resultRows = [{ _id: '507f1f77bcf86cd799439012', title: 'Ada travel tips' }];
    const pipelineExec = vi.fn().mockResolvedValue(resultRows);
    const aggregate = vi.fn(() => ({ exec: pipelineExec }));
    const populate = vi.fn().mockResolvedValue(resultRows);
    const countDocuments = vi.fn(() => ({ exec: vi.fn().mockResolvedValue(21) }));
    const postModel = {
      collection: { name: 'posts' },
      aggregate,
      populate,
      countDocuments,
    };
    const matchingAuthors = [{ _id: authorId }];
    const userModel = {
      find: vi.fn(() => ({
        select: vi.fn(() => ({
          lean: vi.fn(() => ({ exec: vi.fn().mockResolvedValue(matchingAuthors) })),
        })),
      })),
    };
    const likeModel = { collection: { name: 'postlikes' } };
    const commentModel = { collection: { name: 'comments' } };
    const service = new PostsService(
      postModel as never,
      commentModel as never,
      likeModel as never,
      userModel as never,
      {} as never,
    );

    const result = await service.findAll({ page: 2, limit: 10 } as never, undefined, 'ada.*');

    expect(userModel.find).toHaveBeenCalledWith({ status: { $in: [UserStatus.ACTIVE, UserStatus.SUSPENDED] }, name: /ada\.\*/i });
    expect(aggregate).toHaveBeenCalledOnce();
    const calls = aggregate.mock.calls as unknown as Array<[Array<Record<string, any>>]>;
    const stages = calls[0]![0];
    expect(stages[0]).toMatchObject({
      $match: {
        status: PostStatus.PUBLISHED,
        isHidden: false,
        $or: [
          { title: /ada\.\*/i },
          { tags: /ada\.\*/i },
          { authorId: { $in: [authorId] } },
        ],
      },
    });
    expect(stages).toContainEqual({ $lookup: { from: 'postlikes', localField: '_id', foreignField: 'postId', as: '_likes' } });
    expect(stages).toContainEqual({ $lookup: {
      from: 'comments',
      let: { postId: '$_id' },
      pipeline: [{ $match: { isHidden: false, $expr: { $eq: ['$postId', '$$postId'] } } }],
      as: '_comments',
    } });
    expect(stages).toContainEqual({ $sort: { interactionScore: -1, createdAt: -1 } });
    expect(stages).toContainEqual({ $addFields: {
      likeCount: { $size: '$_likes' },
      commentCount: { $size: '$_comments' },
      interactionScore: { $add: [{ $size: '$_likes' }, { $size: '$_comments' }] },
      excerpt: { $substrCP: ['$content', 0, 200] },
    } });
    expect(stages).toContainEqual({ $project: { _likes: 0, _comments: 0, content: 0 } });
    expect(stages).toContainEqual({ $skip: 10 });
    expect(stages).toContainEqual({ $limit: 10 });
    expect(result).toMatchObject({
      items: resultRows,
      pagination: { page: 2, limit: 10, total: 21, totalPages: 3 },
    });
  });
});
