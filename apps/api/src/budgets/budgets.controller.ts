import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { PrismaService } from '../prisma/prisma.service';
import { CreateBudgetDto, UpdateBudgetDto } from './dto/budget.dto';

interface AuthenticatedRequest extends Request {
  user: { userId: string };
}

function assertValidPeriod(periodStart: Date, periodEnd: Date): void {
  if (periodStart.getTime() >= periodEnd.getTime()) {
    throw new BadRequestException('periodStart deve ser anterior a periodEnd');
  }
}

@Controller('budgets')
@UseGuards(AuthGuard('jwt'))
export class BudgetsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(@Req() req: AuthenticatedRequest) {
    const userId = req.user.userId;
    const budgets = await this.prisma.budget.findMany({
      where: { userId },
      include: {
        category: { select: { id: true, name: true, color: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (budgets.length === 0) return [];

    // Gasto por categoria em uma única consulta, abrangendo o intervalo de
    // todos os orçamentos. Evita o N+1 de um `aggregate` por orçamento.
    const minStart = new Date(Math.min(...budgets.map((b) => b.periodStart.getTime())));
    const maxEnd = new Date(Math.max(...budgets.map((b) => b.periodEnd.getTime())));

    const expenses = await this.prisma.transaction.findMany({
      select: { categoryId: true, amountCents: true, date: true },
      where: {
        userId,
        type: 'expense',
        date: { gte: minStart, lte: maxEnd },
      },
    });

    // Agrupa despesas por categoria para leitura em memoria.
    const spentByCategory = new Map<string, Array<{ amountCents: number; date: Date }>>();
    for (const expense of expenses) {
      if (!expense.categoryId) continue; // sem categoria: nao afeta nenhum orcamento
      const bucket = spentByCategory.get(expense.categoryId) ?? [];
      bucket.push({
        amountCents: Number(String(expense.amountCents)),
        date: expense.date,
      });
      spentByCategory.set(expense.categoryId, bucket);
    }

    return budgets.map((budget) => {
      // As despesas são gravadas com `amountCents` NEGATIVO (o sinal carrega
      // o tipo: negativo = despesa, positivo = receita). Para o gasto do
      // orçamento usamos o valor absoluto — sem isso, `spentCents` saía
      // negativo e `remainingCents` ficava acima do limite.
      const spentCents = (spentByCategory.get(budget.categoryId) ?? [])
        .filter(
          (e) =>
            e.date.getTime() >= budget.periodStart.getTime() &&
            e.date.getTime() <= budget.periodEnd.getTime()
        )
        .reduce((sum, e) => sum + Math.abs(e.amountCents), 0);
      const remaining = Number(budget.amountCents) - spentCents;
      return {
        id: budget.id,
        categoryId: budget.categoryId,
        amountCents: budget.amountCents.toString(),
        periodStart: budget.periodStart,
        periodEnd: budget.periodEnd,
        createdAt: budget.createdAt,
        updatedAt: budget.updatedAt,
        spentCents: spentCents.toString(),
        remainingCents: remaining.toString(),
        category: budget.category,
      };
    });
  }

  @Post()
  async create(@Req() req: AuthenticatedRequest, @Body() dto: CreateBudgetDto) {
    const periodStart = new Date(dto.periodStart);
    const periodEnd = new Date(dto.periodEnd);
    assertValidPeriod(periodStart, periodEnd);

    // A categoria precisa ser do usuário ou do sistema: sem esta checagem,
    // um usuário poderia criar orçamentos sobre categorias de outro.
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

    const budget = await this.prisma.budget.create({
      data: {
        userId: req.user.userId,
        categoryId: dto.categoryId,
        amountCents: String(dto.amountCents),
        periodStart,
        periodEnd,
      },
      include: {
        category: { select: { id: true, name: true, color: true } },
      },
    });
    return {
      ...budget,
      amountCents: budget.amountCents.toString(),
    };
  }

  @Patch(':id')
  async update(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: UpdateBudgetDto
  ) {
    // Valida o período resultante: quando só um lado vem no PATCH, compara
    // com o lado armazenado — por isso a leitura prévia do orçamento.
    if (dto.periodStart !== undefined || dto.periodEnd !== undefined) {
      const current = await this.prisma.budget.findFirst({
        where: { id, userId: req.user.userId },
        select: { periodStart: true, periodEnd: true },
      });
      if (!current) {
        throw new NotFoundException('Orçamento não encontrado');
      }
      assertValidPeriod(
        dto.periodStart !== undefined ? new Date(dto.periodStart) : current.periodStart,
        dto.periodEnd !== undefined ? new Date(dto.periodEnd) : current.periodEnd,
      );
    }

    const budget = await this.prisma.budget.update({
      where: { id, userId: req.user.userId },
      data: {
        ...(dto.amountCents !== undefined && { amountCents: String(dto.amountCents) }),
        ...(dto.periodStart !== undefined && {
          periodStart: new Date(dto.periodStart),
        }),
        ...(dto.periodEnd !== undefined && {
          periodEnd: new Date(dto.periodEnd),
        }),
      },
      include: {
        category: { select: { id: true, name: true, color: true } },
      },
    });
    return {
      ...budget,
      amountCents: budget.amountCents.toString(),
    };
  }

  @Delete(':id')
  async remove(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    await this.prisma.budget.delete({
      where: { id, userId: req.user.userId },
    });
    return { id };
  }
}
