import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { EmailAlreadyRegisteredError, InvalidCredentialsError } from '../common/errors/domain.errors';
import { EnvironmentVariables } from '../config/env.validation';
import { UsersService } from '../users/users.service';
import { User } from '../users/user.entity';
import { JwtPayload } from './auth-user';
import { LoginDto, RegisterDto, TokenResponseDto } from './dto/auth.dto';

const BCRYPT_ROUNDS = 10;
// Hash fixo usado quando o e-mail não existe, para o tempo de resposta não revelar
// quais e-mails estão cadastrados (mitiga enumeração de usuários).
const DUMMY_HASH = bcrypt.hashSync('senha-ficticia-para-tempo-constante', BCRYPT_ROUNDS);

@Injectable()
export class AuthService {
  constructor(
    private readonly users: UsersService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  async register(dto: RegisterDto): Promise<User> {
    if (await this.users.existsByEmail(dto.email)) {
      throw new EmailAlreadyRegisteredError();
    }
    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);
    return this.users.create({ name: dto.name, email: dto.email, passwordHash });
  }

  async login(dto: LoginDto): Promise<TokenResponseDto> {
    const user = await this.users.findByEmailWithPassword(dto.email);
    const passwordOk = await bcrypt.compare(dto.password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !passwordOk) {
      throw new InvalidCredentialsError();
    }

    const payload: JwtPayload = { sub: user.id, email: user.email };
    const expiresIn = this.config.get('JWT_EXPIRES_IN_SECONDS', { infer: true });
    const accessToken = await this.jwt.signAsync(payload, { expiresIn });
    return { accessToken, tokenType: 'Bearer', expiresIn };
  }
}
