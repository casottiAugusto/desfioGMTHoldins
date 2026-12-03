import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import {
  EmailAlreadyRegisteredError,
  InvalidCredentialsError,
} from '../common/errors/domain.errors';
import { EnvironmentVariables } from '../config/env.validation';
import { UsersService } from '../users/users.service';
import { AuthService } from './auth.service';

describe('AuthService', () => {
  const users = {
    existsByEmail: jest.fn(),
    create: jest.fn(),
    findByEmailWithPassword: jest.fn(),
  };
  const jwt = { signAsync: jest.fn().mockResolvedValue('jwt-token') };
  const config = { get: jest.fn().mockReturnValue(3600) };

  const service = new AuthService(
    users as unknown as UsersService,
    jwt as unknown as JwtService,
    config as unknown as ConfigService<EnvironmentVariables, true>,
  );

  beforeEach(() => jest.clearAllMocks());

  it('cadastra usuário guardando apenas o hash da senha', async () => {
    users.existsByEmail.mockResolvedValue(false);
    users.create.mockImplementation(async (data) => ({ id: 'u1', ...data }));

    await service.register({ name: 'Maria', email: 'maria@example.com', password: 'Senha1234' });

    const saved = users.create.mock.calls[0][0];
    expect(saved.passwordHash).not.toBe('Senha1234');
    expect(await bcrypt.compare('Senha1234', saved.passwordHash)).toBe(true);
  });

  it('recusa e-mail já cadastrado', async () => {
    users.existsByEmail.mockResolvedValue(true);
    await expect(
      service.register({ name: 'Maria', email: 'maria@example.com', password: 'Senha1234' }),
    ).rejects.toBeInstanceOf(EmailAlreadyRegisteredError);
    expect(users.create).not.toHaveBeenCalled();
  });

  it('emite token com sub e email quando as credenciais estão corretas', async () => {
    const passwordHash = await bcrypt.hash('Senha1234', 4);
    users.findByEmailWithPassword.mockResolvedValue({
      id: 'u1',
      email: 'maria@example.com',
      passwordHash,
    });

    const result = await service.login({ email: 'maria@example.com', password: 'Senha1234' });

    expect(result).toEqual({ accessToken: 'jwt-token', tokenType: 'Bearer', expiresIn: 3600 });
    expect(jwt.signAsync).toHaveBeenCalledWith(
      { sub: 'u1', email: 'maria@example.com' },
      { expiresIn: 3600 },
    );
  });

  it('recusa senha incorreta', async () => {
    users.findByEmailWithPassword.mockResolvedValue({
      id: 'u1',
      email: 'maria@example.com',
      passwordHash: await bcrypt.hash('Senha1234', 4),
    });
    await expect(
      service.login({ email: 'maria@example.com', password: 'errada123' }),
    ).rejects.toBeInstanceOf(InvalidCredentialsError);
  });

  it('recusa e-mail inexistente com o mesmo erro (sem revelar cadastro)', async () => {
    users.findByEmailWithPassword.mockResolvedValue(null);
    await expect(
      service.login({ email: 'ninguem@example.com', password: 'Senha1234' }),
    ).rejects.toBeInstanceOf(InvalidCredentialsError);
  });
});
