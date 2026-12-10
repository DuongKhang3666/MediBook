import { Injectable } from '@nestjs/common';
import * as argon2 from 'argon2';

/** argon2id hashing (SYSTEM_DESIGN 14). */
@Injectable()
export class PasswordService {
  private dummyHash?: Promise<string>;

  hash(plain: string): Promise<string> {
    return argon2.hash(plain, { type: argon2.argon2id });
  }

  async verify(hash: string, plain: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, plain);
    } catch {
      return false;
    }
  }

  /** Burns the same CPU as a real verify so unknown emails are not distinguishable by timing. */
  async verifyDummy(plain: string): Promise<void> {
    this.dummyHash ??= this.hash('medibook-timing-equaliser');
    await this.verify(await this.dummyHash, plain);
  }
}
