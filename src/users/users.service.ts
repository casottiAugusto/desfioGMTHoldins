import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EmailAlreadyRegisteredError, ResourceNotFoundError } from '../common/errors/domain.errors';
import { isUniqueViolation } from '../common/http/pg-errors';
import { User } from './user.entity';

@Injectable()
export class UsersService {
  constructor(@InjectRepository(User) private readonly users: Repository<User>) {}

  async create(data: { name: string; email: string; passwordHash: string }): Promise<User> {
    try {
      const saved = await this.users.save(this.users.create(data));
      // Não devolve o hash para as camadas superiores.
      delete (saved as Partial<User>).passwordHash;
      return saved;
    } catch (err) {
      if (isUniqueViolation(err)) throw new EmailAlreadyRegisteredError();
      throw err;
    }
  }

  async existsByEmail(email: string): Promise<boolean> {
    return this.users.exists({ where: { email } });
  }

  /** Único ponto que carrega o hash da senha (coluna com select: false). */
  async findByEmailWithPassword(email: string): Promise<User | null> {
    return this.users
      .createQueryBuilder('u')
      .addSelect('u.passwordHash')
      .where('u.email = :email', { email })
      .getOne();
  }

  async findById(id: string): Promise<User> {
    const user = await this.users.findOne({ where: { id } });
    if (!user) throw new ResourceNotFoundError('user', id);
    return user;
  }
}
