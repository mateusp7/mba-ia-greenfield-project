import { randomBytes, randomUUID } from 'node:crypto';
import type { EntityManager } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import { User } from '../users/entities/user.entity';

export async function createVideoChannel(manager: EntityManager) {
  const id = randomUUID();
  const user = await manager.save(User, {
    email: `${id}@example.com`,
    password: 'unused-test-hash',
  });

  return manager.save(Channel, {
    user_id: user.id,
    name: 'Video test channel',
    nickname: id,
  });
}

export function videoDraft(channelId: string) {
  const id = randomUUID();

  return {
    id,
    channel_id: channelId,
    public_id: randomBytes(12).toString('base64url'),
    title: 'Test video',
    source_object_key: `videos/${id}/source`,
    original_filename: 'video.mp4',
    content_type: 'video/mp4',
    expected_size_bytes: '1024',
  };
}
