/* ==========================================================================
 * HTML5 Genetic Cars - Single-file bundle (no npm/browserify required)
 * Open index.html directly in a browser.
 * ========================================================================== */
import RAPIER from '../lib/rapier2d-compat.js';

(function () {

  // Box2D used groupIndex -1 so car parts never collided with each other.
  // Rapier collision groups: membership << 16 | filter mask.
  var CAR_COLLISION_GROUPS = (0x0002 << 16) | 0x0001;
  var FLOOR_COLLISION_GROUPS = (0x0001 << 16) | 0xFFFF;

  // High enough that every possible genome clears the floor at spawn.
  var CHASSIS_START_Y = 2.0;

  // Record ghost replays every N physics steps instead of every step.
  var REPLAY_FRAME_SKIP = 2;

  /* -------------------------------------------------------------------------
   * machine-learning/random.js
   * ------------------------------------------------------------------------- */


  const random = {
    shuffleIntegers(prop, generator) {
      return random.mapToShuffle(prop, random.createNormals({
        length: prop.length || 10,
        inclusive: true,
      }, generator));
    },
    createIntegers(prop, generator) {
      return random.mapToInteger(prop, random.createNormals({
        length: prop.length,
        inclusive: true,
      }, generator));
    },
    createFloats(prop, generator) {
      return random.mapToFloat(prop, random.createNormals({
        length: prop.length,
        inclusive: true,
      }, generator));
    },
    createNormals(prop, generator) {
      var l = prop.length;
      var values = [];
      for (var i = 0; i < l; i++) {
        values.push(
          createNormal(prop, generator)
        );
      }
      return values;
    },
    mapToShuffle(prop, normals) {
      var offset = prop.offset || 0;
      var limit = prop.limit || prop.length;
      var sorted = normals.slice().sort(function (a, b) {
        return a - b;
      });
      return normals.map(function (val) {
        return sorted.indexOf(val);
      }).map(function (i) {
        return i + offset;
      }).slice(0, limit);
    },
    mapToInteger(prop, normals) {
      prop = {
        min: prop.min || 0,
        range: prop.range || 10,
        length: prop.length
      }
      return random.mapToFloat(prop, normals).map(function (float) {
        return Math.round(float);
      });
    },
    mapToFloat(prop, normals) {
      prop = {
        min: prop.min || 0,
        range: prop.range || 1
      }
      return normals.map(function (normal) {
        var min = prop.min;
        var range = prop.range;
        return min + normal * range
      })
    },
    mutateReplace(prop, generator, originalValues, mutation_range, chanceToMutate) {
      var factor = (prop.factor || 1) * mutation_range;
      return originalValues.map(function (originalValue) {
        if (generator() > chanceToMutate) {
          return originalValue;
        }

        // Calculate bounds based on the factor, centered around the original value
        var minBound = Math.max(0, originalValue - (factor / 2));
        var maxBound = Math.min(1, originalValue + (factor / 2));

        // Pick a completely random flat value within those bounds
        // Fallback to 0-1 if factor is >= 1 (100% mutation size)
        if (factor >= 1) {
          minBound = 0;
          maxBound = 1;
        }

        var rangeValue = createNormal({ inclusive: true }, generator);
        // Map [0, 1] to [minBound, maxBound]
        return minBound + (rangeValue * (maxBound - minBound));
      });
    }
  };



function createNormal(prop, generator) {
    if (!prop.inclusive) {
      return generator();
    } else {
      return generator() < 0.5 ?
        generator() :
        1 - generator();
    }
  }


  /* -------------------------------------------------------------------------
   * machine-learning/create-instance.js
   * ------------------------------------------------------------------------- */


  var createInstance = {
    createGenerationZero(schema, generator) {
      return Object.keys(schema).reduce(function (instance, key) {
        var schemaProp = schema[key];
        var values = random.createNormals(schemaProp, generator);
        instance[key] = values;
        return instance;
      }, { id: Math.random().toString(32) });
    },
    createCrossBreed(schema, parents, parentChooser) {
      var id = Math.random().toString(32);
      return Object.keys(schema).reduce(function (crossDef, key) {
        var schemaDef = schema[key];
        var values = [];
        for (var i = 0, l = schemaDef.length; i < l; i++) {
          var p = parentChooser(id, key, parents);
          values.push(parents[p][key][i]);
        }
        crossDef[key] = values;
        return crossDef;
      }, {
        id: id,
        ancestry: parents.map(function (parent) {
          return {
            id: parent.id,
            ancestry: parent.ancestry,
          };
        })
      });
    },
    createMutatedClone(schema, generator, parent, factor, chanceToMutate) {
      var mutateFn = random.mutateReplace;
      return Object.keys(schema).reduce(function (clone, key) {
        var schemaProp = schema[key];
        var originalValues = parent[key];
        var values = mutateFn(
          schemaProp, generator, originalValues, factor, chanceToMutate
        );
        clone[key] = values;
        return clone;
      }, {
        id: parent.id,
        ancestry: parent.ancestry
      });
    },
    applyTypes(schema, parent) {
      return Object.keys(schema).reduce(function (clone, key) {
        var schemaProp = schema[key];
        var originalValues = parent[key];
        var values;
        switch (schemaProp.type) {
          case "shuffle":
            values = random.mapToShuffle(schemaProp, originalValues); break;
          case "float":
            values = random.mapToFloat(schemaProp, originalValues); break;
          case "integer":
            values = random.mapToInteger(schemaProp, originalValues); break;
          default:
            throw new Error(`Unknown type ${schemaProp.type} of schema for key ${key}`);
        }
        clone[key] = values;
        return clone;
      }, {
        id: parent.id,
        ancestry: parent.ancestry
      });
    },
  }


  /* -------------------------------------------------------------------------
   * car-schema/car-constants.json (inlined)
   * ------------------------------------------------------------------------- */
  var carConstantsData = {
    "wheelCount": 2,
    "wheelMinRadius": 0.2,
    "wheelRadiusRange": 0.5,
    "wheelMinDensity": 40,
    "wheelDensityRange": 100,
    "chassisDensityRange": 300,
    "chassisMinDensity": 30,
    "chassisMinAxis": 0.1,
    "chassisAxisRange": 1.1
  };

  /* -------------------------------------------------------------------------
   * car-schema/construct.js
   * ------------------------------------------------------------------------- */

  var carConstruct = (function () {
    var carConstants = carConstantsData;

    function getCarConstants() { return carConstants; }
    function generateSchema(values) {
      return {
        wheel_radius: { type: "float", length: values.wheelCount, min: values.wheelMinRadius, range: values.wheelRadiusRange, factor: 1 },
        wheel_density: { type: "float", length: values.wheelCount, min: values.wheelMinDensity, range: values.wheelDensityRange, factor: 1 },
        chassis_density: { type: "float", length: 1, min: values.chassisMinDensity, range: values.chassisDensityRange, factor: 1 },
        vertex_list: { type: "float", length: 12, min: values.chassisMinAxis, range: values.chassisAxisRange, factor: 1 },
        wheel_vertex: { type: "shuffle", length: 8, limit: values.wheelCount, factor: 1 },
      };
    }
    return { carConstants: getCarConstants, generateSchema: generateSchema };
  })();


  /* -------------------------------------------------------------------------
   * car-schema/def-to-car.js
   * ------------------------------------------------------------------------- */
  /*
    Rapier 2D translation of the original Box2D car factory.
  */





  function defToCar(normal_def, world, constants) {
    var car_def = createInstance.applyTypes(constants.schema, normal_def)
    var instance = {};
    instance.chassis = createChassis(
      world, car_def.vertex_list, car_def.chassis_density
    );
    var i;

    var wheelCount = car_def.wheel_radius.length;

    // Spawn each wheel exactly at its chassis anchor. Creating it at the
    // world origin leaves a large initial joint error, which Rapier resolves
    // with a single huge impulse and launches the car.
    var chassisStartY = CHASSIS_START_Y;

    instance.wheels = [];
    for (i = 0; i < wheelCount; i++) {
      var anchor = instance.chassis.vertex_list[car_def.wheel_vertex[i]];
      instance.wheels[i] = createWheel(
        world,
        car_def.wheel_radius[i],
        car_def.wheel_density[i],
        anchor.x,
        chassisStartY + anchor.y
      );
    }

    var carmass = instance.chassis.mass();
    for (i = 0; i < wheelCount; i++) {
      carmass += instance.wheels[i].mass();
    }

    for (i = 0; i < wheelCount; i++) {
      var torque = carmass * -constants.gravity.y / car_def.wheel_radius[i];

      var randvertex = instance.chassis.vertex_list[car_def.wheel_vertex[i]];
      var joint = world.createImpulseJoint(
        RAPIER.JointData.revolute(
          { x: randvertex.x, y: randvertex.y },
          { x: 0, y: 0 }
        ),
        instance.chassis,
        instance.wheels[i],
        true
      );

      // Force-based velocity motor: damping chosen so the initial torque
      // matches the old Box2D maxMotorTorque.
      joint.configureMotorModel(RAPIER.MotorModel.ForceBased);
      joint.configureMotorVelocity(
        -constants.motorSpeed,
        torque / Math.abs(constants.motorSpeed)
      );
    }

    return instance;
  }

  function createChassis(world, vertexs, density) {

    var vertex_list = new Array();
    vertex_list.push({ x: vertexs[0], y: 0 });
    vertex_list.push({ x: vertexs[1], y: vertexs[2] });
    vertex_list.push({ x: 0, y: vertexs[3] });
    vertex_list.push({ x: -vertexs[4], y: vertexs[5] });
    vertex_list.push({ x: -vertexs[6], y: 0 });
    vertex_list.push({ x: -vertexs[7], y: -vertexs[8] });
    vertex_list.push({ x: 0, y: -vertexs[9] });
    vertex_list.push({ x: vertexs[10], y: -vertexs[11] });

    var body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(0.0, CHASSIS_START_Y)
    );

    var parts = [];
    for (var i = 0; i < vertex_list.length; i++) {
      var next = (i + 1) % vertex_list.length;
      createChassisPart(world, body, vertex_list[i], vertex_list[next], density);
      parts.push([vertex_list[i], vertex_list[next], { x: 0, y: 0 }]);
    }

    body.vertex_list = vertex_list;
    body.parts = parts;

    return body;
  }


  function createChassisPart(world, body, vertex1, vertex2, density) {
    var a = vertex1, b = vertex2, c = { x: 0, y: 0 };
    // Keep triangle winding CCW so Rapier computes positive mass.
    if ((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) < 0) {
      var tmp = b;
      b = c;
      c = tmp;
    }

    var collider = RAPIER.ColliderDesc.triangle(a, b, c)
      .setDensity(density)
      .setFriction(10)
      .setRestitution(0.2)
      .setCollisionGroups(CAR_COLLISION_GROUPS);

    world.createCollider(collider, body);
  }

  function createWheel(world, radius, density, x, y) {
    var body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(x, y).setCcdEnabled(true)
    );

    var collider = RAPIER.ColliderDesc.ball(radius)
      .setDensity(density)
      .setFriction(1)
      .setRestitution(0.2)
      .setCollisionGroups(CAR_COLLISION_GROUPS);

    world.createCollider(collider, body);

    body.radius = radius;
    body.density = density;

    return body;
  }


  /* -------------------------------------------------------------------------
   * car-schema/run.js
   * ------------------------------------------------------------------------- */


  var carRun = {
    getInitialState: getInitialState,
    updateState: updateState,
    getStatus: getStatus,
    calculateScore: calculateScore,
  };

  function getInitialState(world_def) {
    return {
      frames: 0,
      health: world_def.max_car_health,
      maxPositiony: 0,
      minPositiony: 0,
      maxPositionx: 0,
    };
  }

  function updateState(constants, worldConstruct, state) {
    if (state.health <= 0) {
      throw new Error("Already Dead");
    }
    if (state.maxPositionx > constants.finishLine) {
      throw new Error("already Finished");
    }

    // check health
    var position = worldConstruct.chassis.translation();
    // check if car reached end of the path
    var nextState = {
      frames: state.frames + 1,
      maxPositionx: position.x > state.maxPositionx ? position.x : state.maxPositionx,
      maxPositiony: position.y > state.maxPositiony ? position.y : state.maxPositiony,
      minPositiony: position.y < state.minPositiony ? position.y : state.minPositiony
    };

    if (position.x > constants.finishLine) {
      nextState.health = state.health;
      return nextState;
    }

    if (position.x > state.maxPositionx + 0.02) {
      nextState.health = constants.max_car_health;
      return nextState;
    }
    nextState.health = state.health - 1;
    if (Math.abs(worldConstruct.chassis.linvel().x) < 0.001) {
      nextState.health -= 5;
    }
    return nextState;
  }

  function getStatus(state, constants) {
    if (hasFailed(state, constants)) return -1;
    if (hasSuccess(state, constants)) return 1;
    return 0;
  }

  function hasFailed(state /*, constants */) {
    return state.health <= 0;
  }
  function hasSuccess(state, constants) {
    return state.maxPositionx > constants.finishLine;
  }

  function calculateScore(state, constants) {
    var avgspeed = (state.maxPositionx / state.frames) * constants.box2dfps;
    var position = state.maxPositionx;
    var score = position + avgspeed;
    return {
      v: score,
      s: avgspeed,
      x: position,
      y: state.maxPositiony,
      y2: state.minPositiony
    }
  }


  /* -------------------------------------------------------------------------
   * generation-config/selectFromAllParents.js
   * ------------------------------------------------------------------------- */

  function flatRankSelect(parents) {
    var totalParents = parents.length;
    var parentIndex = -1;
    for (var k = 0; k < totalParents; k++) {
      if (Math.random() <= 0.2) {
        parentIndex = k;
        break;
      }
    }
    if (parentIndex === -1) {
      parentIndex = Math.floor(Math.random() * totalParents);
    }
    return parentIndex;
  }


  /* -------------------------------------------------------------------------
   * generation-config/pickParent.js
   * ------------------------------------------------------------------------- */
  var nAttributes = 15;


  function pickParent(currentChoices, chooseId, key /* , parents */) {
    if (!currentChoices.has(chooseId)) {
      currentChoices.set(chooseId, initializePick())
    }

    var state = currentChoices.get(chooseId);
    state.i++
    if (["wheel_radius", "wheel_vertex", "wheel_density"].indexOf(key) > -1) {
      state.curparent = cw_chooseParent(state);
      return state.curparent;
    }
    state.curparent = cw_chooseParent(state);
    return state.curparent;

    function cw_chooseParent(state) {
      var curparent = state.curparent;
      var attributeIndex = state.i;
      var swapPoint1 = state.swapPoint1
      var swapPoint2 = state.swapPoint2
      if ((swapPoint1 == attributeIndex) || (swapPoint2 == attributeIndex)) {
        return curparent == 1 ? 0 : 1
      }
      return curparent
    }

    function initializePick() {
      var curparent = 0;

      var swapPoint1 = Math.floor(Math.random() * (nAttributes));
      var swapPoint2 = swapPoint1;
      while (swapPoint2 == swapPoint1) {
        swapPoint2 = Math.floor(Math.random() * (nAttributes));
      }
      var i = 0;
      return {
        curparent: curparent,
        i: i,
        swapPoint1: swapPoint1,
        swapPoint2: swapPoint2
      }
    }
  }


  /* -------------------------------------------------------------------------
   * generation-config/generateRandom.js
   * ------------------------------------------------------------------------- */


  function generateRandom() {
    return Math.random();
  }


  /* -------------------------------------------------------------------------
   * generation-config/index.js
   * ------------------------------------------------------------------------- */

  var generationConfig = (function () {
    var carConstants = carConstruct.carConstants();
    var schema = carConstruct.generateSchema(carConstants);
    var constants = {
      generationSize: 20, schema: schema, championLength: 1,
      mutation_range: 1, gen_mutation: 0.05
    };
    var fn = function () {
      var currentChoices = new Map();
      return Object.assign({}, constants, {
        selectFromAllParents: flatRankSelect,
        generateRandom: generateRandom,
        pickParent: pickParent.bind(void 0, currentChoices),
      });
    };
    fn.constants = constants;
    return fn;
  })();


  /* -------------------------------------------------------------------------
   * machine-learning/genetic-algorithm/manage-round.js
   * ------------------------------------------------------------------------- */
  var manageRound = (function () {
    var create = createInstance;



    function generationZero(config) {
      var generationSize = config.generationSize,
        schema = config.schema;
      var cw_carGeneration = [];
      for (var k = 0; k < generationSize; k++) {
        var def = create.createGenerationZero(schema, function () {
          return Math.random()
        });
        def.index = k;
        cw_carGeneration.push(def);
      }
      return {
        counter: 0,
        generation: cw_carGeneration,
      };
    }

    function nextGeneration(
      previousState,
      scores,
      config
    ) {
      var champion_length = config.championLength,
        generationSize = config.generationSize,
        selectFromAllParents = config.selectFromAllParents;

      var newGeneration = new Array();
      var newborn;
      for (var k = 0; k < champion_length; k++) {
        ``
        scores[k].def.is_elite = true;
        scores[k].def.index = k;
        newGeneration.push(scores[k].def);
      }
      var parentList = [];
      for (k = champion_length; k < generationSize; k++) {
        var parent1 = selectFromAllParents(scores, parentList);
        var parent2 = parent1;
        while (parent2 == parent1) {
          parent2 = selectFromAllParents(scores, parentList, parent1);
        }
        var pair = [parent1, parent2]
        parentList.push(pair);
        newborn = makeChild(config,
          pair.map(function (parent) { return scores[parent].def; })
        );
        newborn = mutate(config, newborn);
        newborn.is_elite = false;
        newborn.index = k;
        newGeneration.push(newborn);
      }

      return {
        counter: previousState.counter + 1,
        generation: newGeneration,
      };
    }


    function makeChild(config, parents) {
      var schema = config.schema,
        pickParent = config.pickParent;
      return create.createCrossBreed(schema, parents, pickParent)
    }


    function mutate(config, parent) {
      var schema = config.schema,
        mutation_range = config.mutation_range,
        gen_mutation = config.gen_mutation,
        generateRandom = config.generateRandom;
      return create.createMutatedClone(
        schema,
        generateRandom,
        parent,
        Math.max(mutation_range),
        gen_mutation
      )
    }

    return { generationZero: generationZero, nextGeneration: nextGeneration };
  })();


  /* -------------------------------------------------------------------------
   * machine-learning/simulated-annealing/manage-round.js
   * ------------------------------------------------------------------------- */
  var manageRoundSA = (function () {
    var create = createInstance;



    function generationZero(config) {
      var oldStructure = create.createGenerationZero(
        config.schema, config.generateRandom
      );
      var newStructure = createStructure(config, 1, oldStructure);

      var k = 0;

      return {
        counter: 0,
        k: k,
        generation: [newStructure, oldStructure]
      }
    }

    function nextGeneration(previousState, scores, config) {
      var nextState = {
        k: (previousState.k + 1) % config.generationSize,
        counter: previousState.counter + (previousState.k === config.generationSize ? 1 : 0)
      };
      // gradually get closer to zero temperature (but never hit it)
      var oldDef = previousState.curDef || previousState.generation[1];
      var oldScore = previousState.score || scores[1].score.v;

      var newDef = previousState.generation[0];
      var newScore = scores[0].score.v;


      var temp = Math.pow(Math.E, -nextState.counter / config.generationSize);

      var scoreDiff = newScore - oldScore;
      // If the next point is higher, change location
      if (scoreDiff > 0) {
        nextState.curDef = newDef;
        nextState.score = newScore;
        // Else we want to increase likelyhood of changing location as we get
      } else if (Math.random() > Math.exp(-scoreDiff / (nextState.k * temp))) {
        nextState.curDef = newDef;
        nextState.score = newScore;
      } else {
        nextState.curDef = oldDef;
        nextState.score = oldScore;
      }


      nextState.generation = [createStructure(config, temp, nextState.curDef)];

      return nextState;
    }


    function createStructure(config, mutation_range, parent) {
      var schema = config.schema,
        gen_mutation = 1,
        generateRandom = config.generateRandom;
      return create.createMutatedClone(
        schema,
        generateRandom,
        parent,
        mutation_range,
        gen_mutation
      )
    }

    return { generationZero: generationZero, nextGeneration: nextGeneration };
  })();


  /* -------------------------------------------------------------------------
   * ghost/car-to-ghost.js
   * ------------------------------------------------------------------------- */

  function ghost_get_frame(car) {
    var pos = car.chassis.translation();
    var out = {
      chassis: ghost_get_chassis(car.chassis),
      wheels: [],
      pos: { x: pos.x, y: pos.y }
    };

    for (var i = 0; i < car.wheels.length; i++) {
      out.wheels[i] = ghost_get_wheel(car.wheels[i]);
    }

    return out;
  }

  function ghost_get_chassis(c) {
    var gc = [];

    for (var i = 0; i < c.parts.length; i++) {
      var part = c.parts[i];
      gc.push({
        vtx: part.map(function (p) { return bodyWorldPoint(c, p); }),
        num: 3
      });
    }

    return gc;
  }

  function ghost_get_wheel(w) {
    return [{
      pos: bodyWorldPoint(w, { x: 0, y: 0 }),
      rad: w.radius,
      ang: w.rotation()
    }];
  }


  /* -------------------------------------------------------------------------
   * ghost/index.js
   * ------------------------------------------------------------------------- */
  var ghost_fns = (function () {
    var enable_ghost = true;







    function ghost_create_replay() {
      if (!enable_ghost)
        return null;

      return {
        num_frames: 0,
        frames: [],
      }
    }

    function ghost_create_ghost() {
      if (!enable_ghost)
        return null;

      return {
        replay: null,
        frame: 0,
        dist: -100
      }
    }

    function ghost_reset_ghost(ghost) {
      if (!enable_ghost)
        return;
      if (ghost == null)
        return;
      ghost.frame = 0;
    }

    function ghost_pause(ghost) {
      if (ghost != null)
        ghost.old_frame = ghost.frame;
      ghost_reset_ghost(ghost);
    }

    function ghost_resume(ghost) {
      if (ghost != null)
        ghost.frame = ghost.old_frame;
    }

    function ghost_get_position(ghost) {
      if (!enable_ghost)
        return;
      if (ghost == null)
        return;
      if (ghost.frame < 0)
        return;
      if (ghost.replay == null)
        return;
      var frame = ghost.replay.frames[ghost.frame];
      if (!frame) return;
      return frame.pos;
    }

    function ghost_compare_to_replay(replay, ghost, max) {
      if (!enable_ghost)
        return;
      if (ghost == null)
        return;
      if (replay == null)
        return;

      if (ghost.dist < max) {
        ghost.replay = replay;
        ghost.dist = max;
        ghost.frame = 0;
      }
    }

    function ghost_move_frame(ghost) {
      if (!enable_ghost)
        return;
      if (ghost == null)
        return;
      if (ghost.replay == null)
        return;
      ghost.frame++;
      if (ghost.frame >= ghost.replay.num_frames)
        ghost.frame = ghost.replay.num_frames - 1;
    }

    function ghost_add_replay_frame(replay, car) {
      if (!enable_ghost)
        return;
      if (replay == null)
        return;

      var frame = ghost_get_frame(car);
      replay.frames.push(frame);
      replay.num_frames++;
    }

    function ghost_draw_frame(ctx, ghost, camera) {
      var zoom = camera.zoom;
      if (!enable_ghost)
        return;
      if (ghost == null)
        return;
      if (ghost.frame < 0)
        return;
      if (ghost.replay == null)
        return;

      var frame = ghost.replay.frames[ghost.frame];
      if (!frame) return;

      // wheel style
      ctx.fillStyle = "#eee";
      ctx.strokeStyle = "#aaa";
      ctx.lineWidth = 1 / zoom;

      for (var i = 0; i < frame.wheels.length; i++) {
        for (var w in frame.wheels[i]) {
          ghost_draw_circle(ctx, frame.wheels[i][w].pos, frame.wheels[i][w].rad, frame.wheels[i][w].ang);
        }
      }

      // chassis style
      ctx.strokeStyle = "#aaa";
      ctx.fillStyle = "#eee";
      ctx.lineWidth = 1 / zoom;
      ctx.beginPath();
      for (var c in frame.chassis)
        ghost_draw_poly(ctx, frame.chassis[c].vtx, frame.chassis[c].num);
      ctx.fill();
      ctx.stroke();
    }

    function ghost_draw_poly(ctx, vtx, n_vtx) {
      ctx.moveTo(vtx[0].x, vtx[0].y);
      for (var i = 1; i < n_vtx; i++) {
        ctx.lineTo(vtx[i].x, vtx[i].y);
      }
      ctx.lineTo(vtx[0].x, vtx[0].y);
    }

    function ghost_draw_circle(ctx, center, radius, angle) {
      ctx.beginPath();
      ctx.arc(center.x, center.y, radius, 0, 2 * Math.PI, true);

      ctx.moveTo(center.x, center.y);
      ctx.lineTo(center.x + radius * Math.cos(angle), center.y + radius * Math.sin(angle));

      ctx.fill();
      ctx.stroke();
    }

    return {
      ghost_create_replay: ghost_create_replay, ghost_create_ghost: ghost_create_ghost,
      ghost_pause: ghost_pause, ghost_resume: ghost_resume,
      ghost_get_position: ghost_get_position, ghost_compare_to_replay: ghost_compare_to_replay,
      ghost_move_frame: ghost_move_frame, ghost_add_replay_frame: ghost_add_replay_frame,
      ghost_draw_frame: ghost_draw_frame, ghost_reset_ghost: ghost_reset_ghost
    };
  })();


  /* -------------------------------------------------------------------------
   * draw/draw-virtual-poly.js
   * ------------------------------------------------------------------------- */


  function bodyWorldPoint(body, p) {
    var t = body.translation();
    var a = body.rotation();
    var c = Math.cos(a), s = Math.sin(a);
    return { x: t.x + c * p.x - s * p.y, y: t.y + s * p.x + c * p.y };
  }

  function cw_drawVirtualPoly(ctx, vtx, n_vtx, tx, ty, cos, sin) {
    // set strokestyle and fillstyle before call
    // call beginPath before call

    var p0x = tx + cos * vtx[0].x - sin * vtx[0].y;
    var p0y = ty + sin * vtx[0].x + cos * vtx[0].y;
    ctx.moveTo(p0x, p0y);
    for (var i = 1; i < n_vtx; i++) {
      ctx.lineTo(
        tx + cos * vtx[i].x - sin * vtx[i].y,
        ty + sin * vtx[i].x + cos * vtx[i].y
      );
    }
    ctx.lineTo(p0x, p0y);
  }


  /* -------------------------------------------------------------------------
   * draw/draw-circle.js
   * ------------------------------------------------------------------------- */



  function cw_drawCircle(ctx, body, radius, color) {
    var p = body.translation();
    var angle = body.rotation();
    ctx.fillStyle = color;

    ctx.beginPath();
    ctx.arc(p.x, p.y, radius, 0, 2 * Math.PI, true);

    ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.x + radius * Math.cos(angle), p.y + radius * Math.sin(angle));

    ctx.fill();
    ctx.stroke();
  }


  /* -------------------------------------------------------------------------
   * draw/draw-floor.js
   * ------------------------------------------------------------------------- */

  function cw_drawFloor(ctx, camera, cw_floorTiles) {
    var camera_x = camera.pos.x;
    var zoom = camera.zoom;
    ctx.strokeStyle = "#000";
    ctx.fillStyle = "#777";
    ctx.lineWidth = 1 / zoom;
    ctx.beginPath();

    var k;
    if (camera.pos.x - 10 > 0) {
      k = Math.floor((camera.pos.x - 10) / 1.5);
    } else {
      k = 0;
    }


    outer_loop:
    for (k; k < cw_floorTiles.length; k++) {
      var tile = cw_floorTiles[k];
      var shapePosition = tile.worldVerts[0].x;
      if ((shapePosition > (camera_x - 5)) && (shapePosition < (camera_x + 10))) {
        cw_drawWorldPoly(ctx, tile.worldVerts);
      }
      if (shapePosition > camera_x + 10) {
        break outer_loop;
      }
    }
    ctx.fill();
    ctx.stroke();
  }

  function cw_drawWorldPoly(ctx, vtx) {
    ctx.moveTo(vtx[0].x, vtx[0].y);
    for (var i = 1; i < vtx.length; i++) {
      ctx.lineTo(vtx[i].x, vtx[i].y);
    }
    ctx.lineTo(vtx[0].x, vtx[0].y);
  }


  /* -------------------------------------------------------------------------
   * draw/scatter-plot.js
   * ------------------------------------------------------------------------- */


  // Called when the Visualization API is loaded.


  /* -------------------------------------------------------------------------
   * draw/plot-graphs.js
   * ------------------------------------------------------------------------- */


  var graph_fns = {
    plotGraphs: function (graphElem, topScoresElem, lastState, scores, config) {
      lastState = lastState || {};
      var generationSize = scores.length
      var graphcanvas = graphElem;
      var graphctx = graphcanvas.getContext("2d");
      var graphwidth = 400;
      var graphheight = 250;
      var nextState = cw_storeGraphScores(
        lastState, scores, generationSize
      );
      var graphMax = cw_graphMax(nextState);
      var yScale = graphheight / graphMax;
      cw_clearGraphics(graphcanvas, graphctx, graphwidth, graphheight);
      cw_plotAverage(nextState, graphctx, yScale);
      cw_plotElite(nextState, graphctx, yScale);
      cw_plotTop(nextState, graphctx, yScale);
      cw_updateGraphScale(graphMax);
      cw_listTopScores(topScoresElem, nextState);
      return nextState;
    },
  };


  function cw_storeGraphScores(lastState, cw_carScores, generationSize) {
    return {
      cw_topScores: (lastState.cw_topScores || [])
        .concat([cw_carScores[0].score]),
      cw_graphAverage: (lastState.cw_graphAverage || []).concat([
        cw_average(cw_carScores, generationSize)
      ]),
      cw_graphElite: (lastState.cw_graphElite || []).concat([
        cw_eliteaverage(cw_carScores, generationSize)
      ]),
      cw_graphTop: (lastState.cw_graphTop || []).concat([
        cw_carScores[0].score.v
      ]),
    }
  }

  function cw_plotTop(state, graphctx, yScale) {
    var cw_graphTop = state.cw_graphTop;
    var graphsize = cw_graphTop.length;
    graphctx.strokeStyle = "#C83B3B";
    graphctx.beginPath();
    graphctx.moveTo(0, 0);
    for (var k = 0; k < graphsize; k++) {
      graphctx.lineTo(400 * (k + 1) / graphsize, cw_graphTop[k] * yScale);
    }
    graphctx.stroke();
  }

  function cw_plotElite(state, graphctx, yScale) {
    var cw_graphElite = state.cw_graphElite;
    var graphsize = cw_graphElite.length;
    graphctx.strokeStyle = "#7BC74D";
    graphctx.beginPath();
    graphctx.moveTo(0, 0);
    for (var k = 0; k < graphsize; k++) {
      graphctx.lineTo(400 * (k + 1) / graphsize, cw_graphElite[k] * yScale);
    }
    graphctx.stroke();
  }

  function cw_plotAverage(state, graphctx, yScale) {
    var cw_graphAverage = state.cw_graphAverage;
    var graphsize = cw_graphAverage.length;
    graphctx.strokeStyle = "#3F72AF";
    graphctx.beginPath();
    graphctx.moveTo(0, 0);
    for (var k = 0; k < graphsize; k++) {
      graphctx.lineTo(400 * (k + 1) / graphsize, cw_graphAverage[k] * yScale);
    }
    graphctx.stroke();
  }

  function cw_graphMax(state) {
    var max = 0;
    var series = [state.cw_graphTop, state.cw_graphElite, state.cw_graphAverage];
    for (var s = 0; s < series.length; s++) {
      for (var i = 0; i < series[s].length; i++) {
        if (series[s][i] > max) {
          max = series[s][i];
        }
      }
    }
    return Math.max(10, Math.ceil(max * 1.1 / 10) * 10);
  }

  function cw_updateGraphScale(graphMax) {
    document.getElementById("s100").textContent = Math.round(graphMax);
    document.getElementById("s75").textContent = Math.round(graphMax * 0.75);
    document.getElementById("s50").textContent = Math.round(graphMax * 0.5);
    document.getElementById("s25").textContent = Math.round(graphMax * 0.25);
    document.getElementById("s0").textContent = "0";
  }


  function cw_eliteaverage(scores, generationSize) {
    var sum = 0;
    for (var k = 0; k < Math.floor(generationSize / 2); k++) {
      sum += scores[k].score.v;
    }
    return sum / Math.floor(generationSize / 2);
  }

  function cw_average(scores, generationSize) {
    var sum = 0;
    for (var k = 0; k < generationSize; k++) {
      sum += scores[k].score.v;
    }
    return sum / generationSize;
  }

  function cw_clearGraphics(graphcanvas, graphctx, graphwidth, graphheight) {
    graphcanvas.width = graphcanvas.width;
    graphctx.translate(0, graphheight);
    graphctx.scale(1, -1);
    graphctx.lineWidth = 1;
    graphctx.strokeStyle = "#3F72AF";
    graphctx.beginPath();
    graphctx.moveTo(0, graphheight / 2);
    graphctx.lineTo(graphwidth, graphheight / 2);
    graphctx.moveTo(0, graphheight / 4);
    graphctx.lineTo(graphwidth, graphheight / 4);
    graphctx.moveTo(0, graphheight * 3 / 4);
    graphctx.lineTo(graphwidth, graphheight * 3 / 4);
    graphctx.stroke();
  }

  function cw_listTopScores(elem, state) {
    var cw_topScores = state.cw_topScores;
    var ts = elem;
    ts.innerHTML = "<b>最佳成绩：</b><br />";
    cw_topScores.sort(function (a, b) {
      if (a.v > b.v) {
        return -1
      } else {
        return 1
      }
    });

    for (var k = 0; k < Math.min(10, cw_topScores.length); k++) {
      var topScore = cw_topScores[k];
      var n = "#" + (k + 1) + ":";
      var score = Math.round(topScore.v * 100) / 100;
      var distance = "d:" + Math.round(topScore.x * 100) / 100;
      var yrange = "h:" + Math.round(topScore.y2 * 100) / 100 + "/" + Math.round(topScore.y * 100) / 100 + "m";
      var gen = "(第 " + cw_topScores[k].i + " 代)"

      ts.innerHTML += [n, score, distance, yrange, gen].join(" ") + "<br />";
    }
  }

  /* -------------------------------------------------------------------------
   * draw/draw-car.js
   * ------------------------------------------------------------------------- */




  function drawCar(car_constants, myCar, camera, ctx) {
    var camera_x = camera.pos.x;
    var zoom = camera.zoom;

    var wheelMinDensity = car_constants.wheelMinDensity
    var wheelDensityRange = car_constants.wheelDensityRange

    if (!myCar.alive) {
      return;
    }
    var myCarPos = myCar.getPosition();

    if (myCarPos.x < (camera_x - 5)) {
      // too far behind, don't draw
      return;
    }

    ctx.strokeStyle = "#444";
    ctx.lineWidth = 1 / zoom;

    var wheels = myCar.car.car.wheels;

    for (var i = 0; i < wheels.length; i++) {
      var b = wheels[i];
      var color = Math.round(255 - (255 * (b.density - wheelMinDensity)) / wheelDensityRange).toString();
      var rgbcolor = "rgb(" + color + "," + color + "," + color + ")";
      cw_drawCircle(ctx, b, b.radius, rgbcolor);
    }

    var chassis = myCar.car.car.chassis;
    var chassisAngle = chassis.rotation();
    var chassisCos = Math.cos(chassisAngle);
    var chassisSin = Math.sin(chassisAngle);

    if (myCar.is_elite) {
      ctx.strokeStyle = "#3F72AF";
      ctx.fillStyle = "#DBE2EF";
    } else {
      ctx.strokeStyle = "#F7C873";
      ctx.fillStyle = "#FAEBCD";
    }
    ctx.beginPath();

    for (var p = 0; p < chassis.parts.length; p++) {
      cw_drawVirtualPoly(
        ctx, chassis.parts[p], 3,
        myCarPos.x, myCarPos.y, chassisCos, chassisSin
      );
    }
    ctx.fill();
    ctx.stroke();
  }


  /* -------------------------------------------------------------------------
   * draw/draw-car-stats.js
   * ------------------------------------------------------------------------- */


  var run = carRun;

  /* ========================================================================= */
  /* === Car ================================================================= */
  var cw_Car = function () {
    this.__constructor.apply(this, arguments);
  }

  cw_Car.prototype.__constructor = function (car) {
    this.car = car;
    this.car_def = car.def;
    var car_def = this.car_def;

    this.frames = 0;
    this.alive = true;
    this.is_elite = car.def.is_elite;
    this.healthBar = document.getElementById("health" + car_def.index).style;
    this.healthBarText = document.getElementById("health" + car_def.index).nextSibling.nextSibling;
    this.healthBarText.innerHTML = car_def.index;
    this.minimapmarker = document.getElementById("bar" + car_def.index);

    if (this.is_elite) {
      this.healthBar.backgroundColor = "#3F72AF";
      this.minimapmarker.style.borderLeft = "1px solid #3F72AF";
      this.minimapmarker.innerHTML = car_def.index;
    } else {
      this.healthBar.backgroundColor = "#F7C873";
      this.minimapmarker.style.borderLeft = "1px solid #F7C873";
      this.minimapmarker.innerHTML = car_def.index;
    }

  }

  cw_Car.prototype.getPosition = function () {
    return this.car.car.chassis.translation();
  }

  cw_Car.prototype.kill = function (currentRunner, constants) {
    this.minimapmarker.style.borderLeft = "1px solid #ccc";
    var finishLine = currentRunner.scene.finishLine
    var max_car_health = constants.max_car_health;
    var status = run.getStatus(this.car.state, {
      finishLine: finishLine,
      max_car_health: max_car_health,
    })
    switch (status) {
      case 1: {
        this.healthBar.width = "0";
        break
      }
      case -1: {
        this.healthBarText.innerHTML = "&dagger;";
        this.healthBar.width = "0";
        break
      }
    }
    this.alive = false;

  }




  /* -------------------------------------------------------------------------
   * world/setup-scene.js
   * ------------------------------------------------------------------------- */


  /*
  
  world_def = {
    gravity: {x, y},
    floorseed: string,
    tileDimensions,
    maxFloorTiles,
    floorMode: "fixed" | "mutable" | "flat"
  }
  
  */

  function setupScene(world_def) {

    var world = new RAPIER.World({ x: 0, y: world_def.gravity.y });
    world.timestep = 1 / world_def.box2dfps;
    world.numSolverIterations = world_def.solverIterations;

    var floorTiles = cw_createFloor(
      world,
      world_def.floorseed,
      world_def.tileDimensions,
      world_def.maxFloorTiles,
      world_def.floorMode
    );

    var last_tile = floorTiles[
      floorTiles.length - 1
    ];
    var tile_position = last_tile.worldVerts[3];
    var finishLine = tile_position.x + 5;
    return {
      world: world,
      floorTiles: floorTiles,
      finishLine: finishLine
    };
  }

  function cw_createFloor(world, floorseed, dimensions, maxFloorTiles, floorMode) {
    var last_tile = null;
    var tile_position = { x: -5, y: 0 };
    var cw_floorTiles = [];
    Math.seedrandom(floorseed);
    for (var k = 0; k < maxFloorTiles; k++) {
      var angle;
      if (floorMode === "flat") {
        angle = 0;
      } else if (floorMode === "mutable") {
        // if path is mutable over races, create smoother tracks
        angle = (Math.random() * 3 - 1.5) * 1.2 * k / maxFloorTiles;
      } else {
        // keep old impossible tracks for the default fixed floor
        angle = (Math.random() * 3 - 1.5) * 1.5 * k / maxFloorTiles;
      }
      last_tile = cw_createFloorTile(dimensions, tile_position, angle);
      cw_floorTiles.push(last_tile);
      tile_position = last_tile.worldVerts[3];
    }

    // One polyline collider for the whole track instead of one body per tile.
    var points = [];
    points.push(
      cw_floorTiles[0].worldVerts[0].x,
      cw_floorTiles[0].worldVerts[0].y
    );
    for (var i = 0; i < cw_floorTiles.length; i++) {
      points.push(
        cw_floorTiles[i].worldVerts[3].x,
        cw_floorTiles[i].worldVerts[3].y
      );
    }

    var floorBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    world.createCollider(
      RAPIER.ColliderDesc.polyline(new Float32Array(points))
        .setFriction(0.5)
        .setCollisionGroups(FLOOR_COLLISION_GROUPS),
      floorBody
    );

    return cw_floorTiles;
  }


  function cw_createFloorTile(dim, position, angle) {
    var coords = new Array();
    coords.push({ x: 0, y: 0 });
    coords.push({ x: 0, y: -dim.y });
    coords.push({ x: dim.x, y: -dim.y });
    coords.push({ x: dim.x, y: 0 });

    var center = { x: 0, y: 0 };

    var newcoords = cw_rotateFloorTile(coords, center, angle);
    var worldVerts = newcoords.map(function (p) {
      return { x: position.x + p.x, y: position.y + p.y };
    });

    return {
      verts: newcoords,
      worldVerts: worldVerts,
      position: position
    };
  }

  function cw_rotateFloorTile(coords, center, angle) {
    return coords.map(function (coord) {
      return {
        x: Math.cos(angle) * (coord.x - center.x) - Math.sin(angle) * (coord.y - center.y) + center.x,
        y: Math.sin(angle) * (coord.x - center.x) + Math.cos(angle) * (coord.y - center.y) + center.y,
      };
    });
  }


  /* -------------------------------------------------------------------------
   * world/run.js
   * ------------------------------------------------------------------------- */
  function worldRun(world_def, defs, listeners) {
    if (world_def.floorMode === "mutable") {
      // GHOST DISABLED
      if (world_def.deterministic) {
        world_def.floorseed =
          "floor:" + world_def.seedBase + ":" + (generationState ? generationState.counter : 0);
      } else {
        world_def.floorseed = btoa(Math.seedrandom());
      }
    }

    var scene = setupScene(world_def);
    world_def.finishLine = scene.finishLine;
    scene.world.step();
    var cars = defs.map((def, i) => {
      return {
        index: i,
        def: def,
        car: defToCar(def, scene.world, world_def),
        state: carRun.getInitialState(world_def)
      };
    });
    var alivecars = cars;
    return {
      scene: scene,
      cars: cars,
      step: function () {
        if (alivecars.length === 0) {
          throw new Error("no more cars");
        }
        uiTick++;
        scene.world.step();
        listeners.preCarStep();
        alivecars = alivecars.filter(function (car) {
          car.state = carRun.updateState(
            world_def, car.car, car.state
          );
          var status = carRun.getStatus(car.state, world_def);
          listeners.carStep(car);
          if (status === 0) {
            return true;
          }
          car.score = carRun.calculateScore(car.state, world_def);
          listeners.carDeath(car);

          var world = scene.world;
          var worldCar = car.car;
          world.removeRigidBody(worldCar.chassis);

          for (var w = 0; w < worldCar.wheels.length; w++) {
            world.removeRigidBody(worldCar.wheels[w]);
          }

          return false;
        })
        if (alivecars.length === 0) {
          listeners.generationEnd(cars);
        }
      }
    }

  }


  /* -------------------------------------------------------------------------
   * index.js (main entry)
   * ------------------------------------------------------------------------- */
  // Global Vars




  var plot_graphs = graph_fns.plotGraphs;

  var ghost_draw_frame = ghost_fns.ghost_draw_frame;
  var ghost_create_ghost = ghost_fns.ghost_create_ghost;
  var ghost_add_replay_frame = ghost_fns.ghost_add_replay_frame;
  var ghost_compare_to_replay = ghost_fns.ghost_compare_to_replay;
  var ghost_get_position = ghost_fns.ghost_get_position;
  var ghost_move_frame = ghost_fns.ghost_move_frame;
  var ghost_reset_ghost = ghost_fns.ghost_reset_ghost
  var ghost_pause = ghost_fns.ghost_pause;
  var ghost_resume = ghost_fns.ghost_resume;
  var ghost_create_replay = ghost_fns.ghost_create_replay;

  var ghost;
  var carMap = new Map();

  var doDraw = true;
  var cw_paused = false;
  var debugRenderEnabled = false;
  var cw_animationFrameId = null;

  var box2dfps = 60;
  var screenfps = 60;
  var skipTicks = Math.round(1000 / box2dfps);
  var maxFrameSkip = skipTicks * 2;

  var canvas = document.getElementById("mainbox");
  var ctx = canvas.getContext("2d");

  var camera = {
    speed: 0.05,
    pos: {
      x: 0, y: 0
    },
    target: -1,
    zoom: 70
  }

  var minimapcamera = document.getElementById("minimapcamera").style;
  var minimapholder = document.querySelector("#minimapholder");

  var minimapcanvas = document.getElementById("minimap");
  var minimapctx = minimapcanvas.getContext("2d");
  var minimapscale = 3;
  var minimapfogdistance = 0;
  var lastFloorSeed = null;
  var fogdistance = document.getElementById("minimapfog").style;


  var carConstants = carConstruct.carConstants();


  var max_car_health = box2dfps * 10;

  var cw_ghostReplayInterval = null;

  var distanceMeter = document.getElementById("distancemeter");
  var heightMeter = document.getElementById("heightmeter");

  var leaderPosition = {
    x: 0, y: 0
  }

  minimapcamera.width = 12 * minimapscale + "px";
  minimapcamera.height = 6 * minimapscale + "px";


  // ======= WORLD STATE ======


  var world_def = {
    gravity: { x: 0.0, y: -9.81 },
    floorseed: btoa(Math.seedrandom()),
    seedBase: "",
    deterministic: false,
    tileDimensions: { x: 1.5, y: 0.15 },
    maxFloorTiles: 200,
    floorMode: "fixed",
    box2dfps: box2dfps,
    // Benchmarked 4/6/8 iterations: step cost is dominated by collision
    // handling here, so keep 8 for the best constraint stability.
    solverIterations: 8,
    motorSpeed: 20,
    max_car_health: max_car_health,
    schema: generationConfig.constants.schema
  }

  var cw_deadCars;
  var graphState = {
    cw_topScores: [],
    cw_graphAverage: [],
    cw_graphElite: [],
    cw_graphTop: [],
  };

  function resetGraphState() {
    graphState = {
      cw_topScores: [],
      cw_graphAverage: [],
      cw_graphElite: [],
      cw_graphTop: [],
    };
  }



  // ==========================

  var generationState;

  // ======== Activity State ====
  var currentRunner;
  var uiTick = 0;
  var UI_UPDATE_EVERY = 3;
  var loops = 0;
  var nextGameTick = (new Date).getTime();

  function showDistance(distance, height) {
    distanceMeter.innerHTML = distance + " 米<br />";
    heightMeter.innerHTML = height + " 米";
    if (distance > minimapfogdistance) {
      fogdistance.width = 800 - Math.round(distance + 15) * minimapscale + "px";
      minimapfogdistance = distance;
    }
  }



  /* === END Car ============================================================= */
  /* ========================================================================= */


  /* ========================================================================= */
  /* ==== Generation ========================================================= */

  function cw_generationZero() {

    generationState = manageRound.generationZero(generationConfig());
  }

  function resetCarUI() {
    cw_deadCars = 0;
    leaderPosition = {
      x: 0, y: 0
    };
    document.getElementById("generation").innerHTML = generationState.counter.toString();
    document.getElementById("cars").innerHTML = "";
    document.getElementById("population").innerHTML = generationConfig.constants.generationSize.toString();
  }

  /* ==== END Genration ====================================================== */
  /* ========================================================================= */

  /* ========================================================================= */
  /* ==== Drawing ============================================================ */

  function cw_drawScreen() {
    var floorTiles = currentRunner.scene.floorTiles;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    cw_setCameraPosition();
    var camera_x = camera.pos.x;
    var camera_y = camera.pos.y;
    var zoom = camera.zoom;
    ctx.translate(200 - (camera_x * zoom), 200 + (camera_y * zoom));
    ctx.scale(zoom, -zoom);
    cw_drawFloor(ctx, camera, floorTiles);
    ghost_draw_frame(ctx, ghost, camera);
    cw_drawCars();
    cw_drawDebugWorld(ctx);
    ctx.restore();
  }

  function cw_drawDebugWorld(ctx) {
    if (!debugRenderEnabled || !currentRunner) {
      return;
    }
    var buffers = currentRunner.scene.world.debugRender();
    var v = buffers.vertices;
    ctx.save();
    ctx.lineWidth = 1 / camera.zoom;
    ctx.strokeStyle = "rgba(0, 200, 255, 0.9)";
    ctx.beginPath();
    for (var i = 0; i + 3 < v.length; i += 4) {
      ctx.moveTo(v[i], v[i + 1]);
      ctx.lineTo(v[i + 2], v[i + 3]);
    }
    ctx.stroke();
    ctx.restore();
  }

  function cw_minimapCamera() {
    var camera_x = camera.pos.x
    var camera_y = camera.pos.y
    minimapcamera.left = Math.round((2 + camera_x) * minimapscale) + "px";
    minimapcamera.top = Math.round((31 - camera_y) * minimapscale) + "px";
  }

  function cw_setCameraTarget(k) {
    if (k === -1) {
      camera.target = -1;
      return;
    }
    // k can be a numeric index from the HTML onclick or a car info object
    if (typeof k === 'number' && currentRunner) {
      var carInfo = currentRunner.cars[k];
      if (carInfo && carMap.has(carInfo)) {
        camera.target = carInfo;
      } else {
        camera.target = -1;
      }
    } else {
      camera.target = k;
    }
  }

  function cw_setCameraPosition() {
    var cameraTargetPosition
    if (camera.target !== -1 && carMap.has(camera.target)) {
      cameraTargetPosition = carMap.get(camera.target).getPosition();
    } else {
      camera.target = -1;
      cameraTargetPosition = leaderPosition;
    }
    var diff_y = camera.pos.y - cameraTargetPosition.y;
    var diff_x = camera.pos.x - cameraTargetPosition.x;
    camera.pos.y -= camera.speed * diff_y;
    camera.pos.x -= camera.speed * diff_x;
    cw_minimapCamera();
  }

  function cw_drawGhostReplay() {
    var floorTiles = currentRunner.scene.floorTiles;
    var carPosition = ghost_get_position(ghost);
    if (!carPosition) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.save();
      cw_setCameraPosition();
      var zoom = camera.zoom;
      ctx.translate(200 - (camera.pos.x * zoom), 200 + (camera.pos.y * zoom));
      ctx.scale(zoom, -zoom);
      cw_drawFloor(ctx, camera, floorTiles);
      cw_drawDebugWorld(ctx);
      ctx.restore();
      return;
    }
    camera.pos.x = carPosition.x;
    camera.pos.y = carPosition.y;
    cw_minimapCamera();
    showDistance(
      Math.round(carPosition.x * 100) / 100,
      Math.round(carPosition.y * 100) / 100
    );
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.translate(
      200 - (carPosition.x * camera.zoom),
      200 + (carPosition.y * camera.zoom)
    );
    ctx.scale(camera.zoom, -camera.zoom);
    ghost_draw_frame(ctx, ghost, camera);
    ghost_move_frame(ghost);
    cw_drawFloor(ctx, camera, floorTiles);
    cw_drawDebugWorld(ctx);
    ctx.restore();
  }


  function cw_drawCars() {
    var cw_carArray = Array.from(carMap.values());
    for (var k = (cw_carArray.length - 1); k >= 0; k--) {
      var myCar = cw_carArray[k];
      drawCar(carConstants, myCar, camera, ctx)
    }
  }

  function toggleDisplay() {
    canvas.width = canvas.width;
    if (doDraw) {
      doDraw = false;
      cw_stopSimulation();
      cw_runningInterval = setInterval(function () {
        var time = performance.now() + (1000 / screenfps);
        while (time > performance.now()) {
          simulationStep();
        }
      }, 1);
    } else {
      doDraw = true;
      clearInterval(cw_runningInterval);
      cw_startSimulation();
    }
  }

  function cw_drawMiniMap() {
    var floorTiles = currentRunner.scene.floorTiles;
    var last_tile = null;
    var tile_position = { x: -5, y: 0 };
    var floorChanged = (lastFloorSeed !== world_def.floorseed);
    lastFloorSeed = world_def.floorseed;
    if (floorChanged) {
      minimapfogdistance = 0;
      fogdistance.width = "800px";
    }
    minimapcanvas.width = minimapcanvas.width;
    minimapctx.strokeStyle = "#3F72AF";
    minimapctx.beginPath();
    minimapctx.moveTo(0, 35 * minimapscale);
    for (var k = 0; k < floorTiles.length; k++) {
      last_tile = floorTiles[k];
      tile_position = last_tile.worldVerts[3];
      minimapctx.lineTo((tile_position.x + 5) * minimapscale, (-tile_position.y + 35) * minimapscale);
    }
    minimapctx.stroke();
  }

  /* ==== END Drawing ======================================================== */
  /* ========================================================================= */
  var uiListeners = {
    preCarStep: function () {
      ghost_move_frame(ghost);
    },
    carStep(car) {
      updateCarUI(car);
    },
    carDeath(carInfo) {

      var k = carInfo.index;

      var car = carInfo.car, score = carInfo.score;
      var cwCar = carMap.get(carInfo);
      cwCar.kill(currentRunner, world_def);

      // refocus camera to leader on death
      if (camera.target == carInfo) {
        cw_setCameraTarget(-1);
      }

      ghost_compare_to_replay(cwCar.replay, ghost, score.v);
      carMap.delete(carInfo);

      score.i = generationState.counter;

      cw_deadCars++;
      var generationSize = generationConfig.constants.generationSize;
      document.getElementById("population").innerHTML = (generationSize - cw_deadCars).toString();

      if (leaderPosition.leader == k) {
        // leader is dead, find new leader
        cw_findLeader();
      }
    },
    generationEnd(results) {
      cleanupRound(results);
      return cw_newRound(results);
    }
  }

  function simulationStep() {
    currentRunner.step();
    if (uiTick % UI_UPDATE_EVERY === 0) {
      showDistance(
        Math.round(leaderPosition.x * 100) / 100,
        Math.round(leaderPosition.y * 100) / 100
      );
    }
  }

  function gameLoop() {
    loops = 0;
    while (!cw_paused && (new Date).getTime() > nextGameTick && loops < maxFrameSkip) {
      nextGameTick += skipTicks;
      loops++;
    }
    simulationStep();
    cw_drawScreen();

    if (!cw_paused) cw_animationFrameId = window.requestAnimationFrame(gameLoop);
  }

  function updateCarUI(carInfo) {
    var k = carInfo.index;
    var car = carMap.get(carInfo);
    var position = car.getPosition();

    if (uiTick % REPLAY_FRAME_SKIP === 0) {
      ghost_add_replay_frame(car.replay, car.car.car);
    }

    if (position.x > leaderPosition.x) {
      leaderPosition = position;
      leaderPosition.leader = k;
    }

    // DOM writes are throttled; leader tracking above stays per-step.
    if (uiTick % UI_UPDATE_EVERY !== 0) {
      return;
    }

    car.minimapmarker.style.left = Math.round((position.x + 5) * minimapscale) + "px";
    car.healthBar.width = Math.round((car.car.state.health / max_car_health) * 100) + "%";
  }

  function cw_findLeader() {
    var lead = 0;
    carMap.forEach(function(cwCar, carInfo) {
      if (!cwCar.alive) {
        return;
      }
      var position = cwCar.getPosition();
      if (position.x > lead) {
        lead = position.x;
        leaderPosition = position;
        leaderPosition.leader = carInfo.index;
      }
    });
  }

  function fastForward() {
    var gen = generationState.counter;
    while (gen === generationState.counter) {
      currentRunner.step();
    }
  }

  function cleanupRound(results) {

    results.sort(function (a, b) {
      if (a.score.v > b.score.v) {
        return -1
      } else {
        return 1
      }
    })
    graphState = plot_graphs(
      document.getElementById("graphcanvas"),
      document.getElementById("topscores"),
      graphState,
      results
    );
  }

  function cw_newRound(results) {
    camera.pos.x = camera.pos.y = 0;
    cw_setCameraTarget(-1);

    // Reset Math.random before generating the next generation. In
    // deterministic mode derive a per-generation stream from the seed.
    if (world_def.deterministic) {
      Math.seedrandom(
        "generation:" + world_def.seedBase + ":" + (generationState.counter + 1)
      );
    } else {
      Math.seedrandom();
    }

    generationState = manageRound.nextGeneration(
      generationState, results, generationConfig()
    );
    if (world_def.floorMode === "mutable") {
      ghost = null;
      // floorseed is derived per generation in worldRun
    } else {
      ghost_reset_ghost(ghost);
    }
    currentRunner = worldRun(world_def, generationState.generation, uiListeners);
    setupCarUI();
    cw_drawMiniMap();
    resetCarUI();
  }

  function cw_startSimulation() {
    cw_paused = false;
    cw_animationFrameId = window.requestAnimationFrame(gameLoop);
  }

  function cw_stopSimulation() {
    cw_paused = true;
    if (cw_animationFrameId) {
      window.cancelAnimationFrame(cw_animationFrameId);
      cw_animationFrameId = null;
    }
  }

  function cw_clearPopulationWorld() {
    carMap.forEach(function (car) {
      car.kill(currentRunner, world_def);
    });
  }

  function cw_resetPopulationUI() {
    document.getElementById("generation").innerHTML = "";
    document.getElementById("cars").innerHTML = "";
    document.getElementById("topscores").innerHTML = "";
    var _gc = document.getElementById("graphcanvas");
    cw_clearGraphics(_gc, _gc.getContext("2d"), 400, 250);
    resetGraphState();
  }

  function cw_resetWorld() {
    doDraw = true;
    cw_stopSimulation();

    var seed = document.getElementById("newseed").value.trim();
    if (seed) {
      world_def.deterministic = true;
      world_def.seedBase = seed;
      world_def.floorseed = seed;
      Math.seedrandom("population:" + seed);
    } else {
      world_def.deterministic = false;
      world_def.seedBase = "";
      world_def.floorseed = btoa(Math.seedrandom());
      Math.seedrandom();
    }

    cw_clearPopulationWorld();
    cw_resetPopulationUI();

    cw_generationZero();
    currentRunner = worldRun(
      world_def, generationState.generation, uiListeners
    );

    ghost = ghost_create_ghost();
    resetCarUI();
    setupCarUI()
    cw_drawMiniMap();

    cw_startSimulation();
  }

  function setupCarUI() {
    currentRunner.cars.map(function (carInfo) {
      var car = new cw_Car(carInfo, carMap);
      carMap.set(carInfo, car);
      car.replay = ghost_create_replay();
      ghost_add_replay_frame(car.replay, car.car.car);
    })
  }


  document.querySelector("#fast-forward").addEventListener("click", function () {
    fastForward()
  });

  document.querySelector("#export-population").addEventListener("click", function () {
    exportPopulation()
  });

  document.querySelector("#import-population").addEventListener("click", function () {
    document.querySelector("#import-file").click();
  });

  document.querySelector("#import-file").addEventListener("change", function (e) {
    var file = e.target.files && e.target.files[0];
    if (file) {
      importPopulation(file);
    }
    e.target.value = "";
  });

  document.querySelector("#toggle-display").addEventListener("click", function () {
    toggleDisplay()
  })

  document.querySelector("#new-population").addEventListener("click", function () {
    cw_stopSimulation();
    cw_clearPopulationWorld();
    cw_resetPopulationUI();
    if (world_def.deterministic) {
      Math.seedrandom("population:" + world_def.seedBase);
    } else {
      Math.seedrandom();
    }
    cw_generationZero();
    ghost = ghost_create_ghost();
    currentRunner = worldRun(world_def, generationState.generation, uiListeners);
    setupCarUI();
    cw_drawMiniMap();
    resetCarUI();
    cw_startSimulation();
  })

  function exportPopulation() {
    var data = {
      version: 1,
      generation: generationState.counter,
      population: generationState.generation,
      floorSeed: world_def.floorseed,
      seedBase: world_def.seedBase,
      deterministic: world_def.deterministic,
      floorMode: world_def.floorMode
    };
    var blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = "genetic-cars-gen-" + generationState.counter + ".json";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(function () { URL.revokeObjectURL(url); }, 0);
  }

  function importPopulation(file) {
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var data = JSON.parse(reader.result);
        var population = data.population;
        var expected = generationConfig.constants.generationSize;
        var schema = generationConfig.constants.schema;

        if (!Array.isArray(population) || population.length !== expected) {
          throw new Error("种群数量必须为 " + expected);
        }
        population.forEach(function (def, i) {
          if (!def || typeof def !== "object") {
            throw new Error("第 " + i + " 个个体无效");
          }
          Object.keys(schema).forEach(function (key) {
            if (!Array.isArray(def[key]) || def[key].length !== schema[key].length) {
              throw new Error("第 " + i + " 个个体缺少有效的 " + key);
            }
          });
          def.index = i;
          if (typeof def.is_elite !== "boolean") {
            def.is_elite = false;
          }
        });

        cw_stopSimulation();
        cw_clearPopulationWorld();
        cw_resetPopulationUI();

        generationState.generation = population;
        generationState.counter = parseInt(data.generation, 10) || 0;

        world_def.floorseed = typeof data.floorSeed === "string"
          ? data.floorSeed : world_def.floorseed;
        world_def.seedBase = typeof data.seedBase === "string"
          ? data.seedBase : "";
        world_def.deterministic = data.deterministic === true;

        var floorValues = { fixed: "0", mutable: "1", flat: "2" };
        if (floorValues.hasOwnProperty(data.floorMode)) {
          world_def.floorMode = data.floorMode;
          document.getElementById("floor").value = floorValues[data.floorMode];
        }

        document.getElementById("newseed").value =
          world_def.deterministic ? world_def.seedBase : world_def.floorseed;

        currentRunner = worldRun(world_def, generationState.generation, uiListeners);
        ghost = ghost_create_ghost();
        setupCarUI();
        cw_drawMiniMap();
        resetCarUI();
        cw_startSimulation();
      } catch (err) {
        alert("导入失败：" + err.message);
      }
    };
    reader.onerror = function () {
      alert("读取文件失败");
    };
    reader.readAsText(file);
  }

  document.querySelector("#debug-render").addEventListener("change", function (e) {
    debugRenderEnabled = e.target.checked;
  });

  document.querySelector("#confirm-reset").addEventListener("click", function () {
    cw_confirmResetWorld()
  })

  function cw_confirmResetWorld() {
    if (confirm('确定要重置世界吗？')) {
      cw_resetWorld();
    } else {
      return false;
    }
  }

  // ghost replay stuff


  function cw_pauseSimulation() {
    cw_stopSimulation();
    ghost_pause(ghost);
  }

  function cw_resumeSimulation() {
    ghost_resume(ghost);
    cw_startSimulation();
  }

  function cw_startGhostReplay() {
    if (!doDraw) {
      toggleDisplay();
    }
    cw_pauseSimulation();
    cw_ghostReplayInterval = setInterval(
      cw_drawGhostReplay,
      Math.round(1000 / (screenfps / REPLAY_FRAME_SKIP))
    );
  }

  function cw_stopGhostReplay() {
    clearInterval(cw_ghostReplayInterval);
    cw_ghostReplayInterval = null;
    cw_findLeader();
    camera.pos.x = leaderPosition.x;
    camera.pos.y = leaderPosition.y;
    cw_resumeSimulation();
  }

  document.querySelector("#toggle-ghost").addEventListener("click", function (e) {
    cw_toggleGhostReplay(e.target)
  })

  function cw_toggleGhostReplay(button) {
    if (cw_ghostReplayInterval == null) {
      cw_startGhostReplay();
      button.value = "继续模拟";
    } else {
      cw_stopGhostReplay();
      button.value = "查看最佳回放";
    }
  }
  // ghost replay stuff END

  // initial stuff, only called once (hopefully)
  function cw_init() {
    // clone silver dot and health bar
    var mmm = document.getElementsByName('minimapmarker')[0];
    var hbar = document.getElementsByName('healthbar')[0];
    var generationSize = generationConfig.constants.generationSize;

    for (var k = 0; k < generationSize; k++) {

      // minimap markers
      var newbar = mmm.cloneNode(true);
      newbar.id = "bar" + k;
      newbar.style.paddingTop = k * 9 + "px";
      minimapholder.appendChild(newbar);

      // health bars
      var newhealth = hbar.cloneNode(true);
      newhealth.getElementsByTagName("DIV")[0].id = "health" + k;
      newhealth.car_index = k;
      document.getElementById("health").appendChild(newhealth);
    }
    mmm.parentNode.removeChild(mmm);
    hbar.parentNode.removeChild(hbar);
    world_def.floorseed = btoa(Math.seedrandom());
    world_def.seedBase = world_def.floorseed;
    world_def.deterministic = false;
    cw_generationZero();
    ghost = ghost_create_ghost();
    resetCarUI();
    currentRunner = worldRun(world_def, generationState.generation, uiListeners);
    setupCarUI();
    cw_drawMiniMap();
    cw_startSimulation();

  }

  function relMouseCoords(event) {
    var totalOffsetX = 0;
    var totalOffsetY = 0;
    var canvasX = 0;
    var canvasY = 0;
    var currentElement = this;

    do {
      totalOffsetX += currentElement.offsetLeft - currentElement.scrollLeft;
      totalOffsetY += currentElement.offsetTop - currentElement.scrollTop;
      currentElement = currentElement.offsetParent
    }
    while (currentElement);

    canvasX = event.pageX - totalOffsetX;
    canvasY = event.pageY - totalOffsetY;

    return { x: canvasX, y: canvasY }
  }
  HTMLDivElement.prototype.relMouseCoords = relMouseCoords;
  minimapholder.onclick = function (event) {
    var coords = minimapholder.relMouseCoords(event);
    var cw_carArray = Array.from(carMap.values());
    var closest = {
      value: cw_carArray[0].car,
      dist: Math.abs(((cw_carArray[0].getPosition().x + 6) * minimapscale) - coords.x),
      x: cw_carArray[0].getPosition().x
    }

    var maxX = 0;
    for (var i = 0; i < cw_carArray.length; i++) {
      var pos = cw_carArray[i].getPosition();
      var dist = Math.abs(((pos.x + 6) * minimapscale) - coords.x);
      if (dist < closest.dist) {
        closest.value = cw_carArray[i].car;
        closest.dist = dist;
        closest.x = pos.x;
      }
      maxX = Math.max(pos.x, maxX);
    }

    if (closest.x == maxX) { // focus on leader again
      cw_setCameraTarget(-1);
    } else {
      cw_setCameraTarget(closest.value);
    }
  }


  document.querySelector("#mutationrate").addEventListener("change", function (e) {
    var elem = e.target
    cw_setMutation(elem.options[elem.selectedIndex].value)
  })

  document.querySelector("#mutationsize").addEventListener("change", function (e) {
    var elem = e.target
    cw_setMutationRange(elem.options[elem.selectedIndex].value)
  })

  document.querySelector("#floor").addEventListener("change", function (e) {
    var elem = e.target
    cw_setFloorMode(elem.options[elem.selectedIndex].value)
  });

  document.querySelector("#gravity").addEventListener("change", function (e) {
    var elem = e.target
    cw_setGravity(elem.options[elem.selectedIndex].value)
  })

  document.querySelector("#elitesize").addEventListener("change", function (e) {
    var elem = e.target
    cw_setEliteSize(elem.options[elem.selectedIndex].value)
  })

  function cw_setMutation(mutation) {
    generationConfig.constants.gen_mutation = parseFloat(mutation);
  }

  function cw_setMutationRange(range) {
    generationConfig.constants.mutation_range = parseFloat(range);
  }

  function cw_setFloorMode(choice) {
    var modes = ["fixed", "mutable", "flat"];
    world_def.floorMode = modes[parseInt(choice, 10)] || "fixed";
  }

  function cw_setGravity(choice) {
    world_def.gravity = { x: 0, y: -parseFloat(choice) };
    var world = currentRunner.scene.world;
    if (world.gravity.y != world_def.gravity.y) {
      world.gravity = { x: 0, y: world_def.gravity.y };
    }
  }

  function cw_setEliteSize(clones) {
    generationConfig.constants.championLength = parseInt(clones, 10);
  }

// Expose to global scope for inline onclick handlers in index.html
  window.cw_setCameraTarget = cw_setCameraTarget;

  RAPIER.init().then(function () {
    cw_init();
  }).catch(function (err) {
    console.error(err);
    alert("Rapier 初始化失败：" + err);
  });


})();
