import { Router, type IRouter } from "express";
import healthRouter from "./health";
import marketRouter from "./market";
import goldRouter from "./gold";
import deltaRouter from "./delta";
import macroRouter from "./macro";
import quantRouter from "./quant";
import spxRouter from "./spx";
import nasdaqRouter from "./nasdaq";
import onsaaV1Router from "./onsaa_v1";

const mainRouter: IRouter = Router();

mainRouter.use(healthRouter);
mainRouter.use(marketRouter);
mainRouter.use(goldRouter);
mainRouter.use(deltaRouter);
mainRouter.use(macroRouter);
mainRouter.use(quantRouter);
mainRouter.use(spxRouter);
mainRouter.use(nasdaqRouter);
mainRouter.use(onsaaV1Router);

export default mainRouter;
