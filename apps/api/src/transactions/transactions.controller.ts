import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { PrismaService } from '../prisma/prisma.service';
import { CreateTransactionDto } from './dto/transaction.dto';
import { ListTransactionsDto } from './dto/list-transactions.dto';
import { AuditLog, AuditAction } from '../audit/audit-log.decorator';

interface AuthenticatedRequest extends Request {
  user: { userId: string };
}

@Controller('transactions')
@UseGuards(AuthGuard('jwt'))
export class TransactionsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(@Req() req: AuthenticatedRequest, @Query() query: ListTransactionsDto) {
    const where = {
      userId: req.user.userId,
      ...(query.type && { type: query.type }),
      ...(query.accountId && { accountId: query.accountId }),
      ...(query.categoryId && { categoryId: query.categoryId }),
      ...((query.from || query.to) && {
        date: {
          ...(query.from && { gte: new Date(query.from) }),
          ...(query.to && { lte: new Date(query.to) }),
        },
      }),
    };

    // Compatibilidade: sem nenhum parâmetro de consulta, mantém o formato
    // antigo (array simples) que a web espera. Com parâmetros, retorna o
    // envelope paginado { data, page, limit, total, totalPages }.
    if (Object.keys(query).length === 0) {
      const transactions = await this.prisma.transaction.findMany({
        where: { userId: req.user.userId },
        orderBy: { date: 'desc' },
        include: {
          account: {
            select: { id: true, name: true },
          },
        },
      });
      return transactions.map((tx) => ({
        ...tx,
        amountCents: tx.amountCents.toString(),
      }));
    }

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const [transactions, total] = await Promise.all([
      this.prisma.transaction.findMany({
        where,
        orderBy: { date: 'desc' },
        include: {
          account: {
            select: { id: true, name: true },
          },
        },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.transaction.count({ where }),
    ]);
    return {
      data: transactions.map((tx) => ({
        ...tx,
        amountCents: tx.amountCents.toString(),
      })),
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    };
  }

  @Post()
  @AuditLog(AuditAction.TRANSACTION_CREATE)
  async create(@Req() req: AuthenticatedRequest, @Body() dto: CreateTransactionDto) {
    // A conta de destino precisa pertencer ao usuário autenticado: sem esta
    // checagem, um usuário poderia lançar transações na conta de outro.
    const account = await this.prisma.financialAccount.findFirst({
      where: { id: dto.accountId, userId: req.user.userId },
      select: { id: true },
    });
    if (!account) {
      throw new NotFoundException('Conta não encontrada');
    }

    // A categoria, quando informada, precisa ser do usuário ou do sistema.
    if (dto.categoryId) {
      const category = await this.prisma.category.findFirst({
        where: {
          id: dto.categoryId,
          OR: [{ userId: req.user.userId }, { userId: null }],
        },
        select: { id: true },
      });
      if (!category) {
        throw new NotFoundException('Categoria não encontrada');
      }
    }

    const transaction = await this.prisma.transaction.create({
      data: {
        accountId: account.id,
        userId: req.user.userId,
        description: dto.description,
        amountCents: String(dto.amountCents),
        type: dto.type,
        categoryId: dto.categoryId ?? null,
        origin: 'manual',
        date: new Date(dto.date),
      },
      include: {
        account: {
          select: { id: true, name: true },
        },
      },
    });

    return {
      ...transaction,
      amountCents: transaction.amountCents.toString(),
    };
  }
}
