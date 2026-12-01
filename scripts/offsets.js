'use strict';
/*
 * ============================================================================
 *  MilkChoco iOS — BẢNG OFFSET TỔNG HỢP (game 1.58.0)
 * ============================================================================
 *  Khi game cập nhật: CHỈ SỬA FILE NÀY. Các script khác đều đọc từ OFFSETS.
 *
 *  Quy ước:
 *    - Offset là địa chỉ tương đối so với module base (ARM64 slice).
 *    - IDA image base = 0x100000000 => offset = IDA_VA - 0x100000000.
 *    - Runtime VA = module_base + offset.
 *    - XIGNCODE là framework riêng: base = module base của "xigncode".
 * ============================================================================
 */

const OFFSETS = {
  game: {
    version: '1.58.0',
    bundleId: 'com.gameparadiso.milkchoco',
    arch: 'arm64',
  },

  
  global: {
    selfPtr:        0x5480730,   // qword -> UserInfor* của người chơi local
    entityMgr:      0x548B320,   // qword -> CEntityObjectMgr* (IsRayBlockedByEntity this)
    gameScenePtr:   0x5484B20,   // qword -> GameScene* (Cloud::MapData::GetGameScene)
    actionList:     0x5486180,   // cocos scheduler: sentinel/head/next list used by sub_100A6FD70
    cameraObj:      0x5485038,   // qword -> Camera* (chính)
    cameraObjAlt:   0x53244d8,   // qword -> Camera* (dự phòng)
    cameraUserInfo: 0x5485030,   // qword -> CameraData::GetCameraUserInformation()
    leaveFlag:      0x548C150,   // u32 -> Cloud::GetLeaveFlag()
    offlineGate:    0x548C18A,   // u8  -> sub_10140034C; bit0 blocks packet send
    camAngleX:      0x548501C,   // float — góc yaw  (Cloud::CameraData)
    camAngleY:      0x5485020,   // float — góc pitch(Cloud::CameraData)
    spreadBloom:    0x548B498,   // u64 — tích lũy bloom giật / độ lệch
    skillTime:      0x548B548,   // float — mốc thời gian dùng skill gần nhất (Cloud::CharData)
    skillDuration:  0x548B550,   // float — độ dài cooldown đang áp dụng
    gameTime:       0x5485138,   // float — thời gian game hiện tại
    skillCharge:    0x548DD08,   // u8 — số lượt skill còn (max 3 cho skill 26, 1 cho skill khác)
    skillCdFlag:    0x548B54C,   // u8 — cờ dùng skill (0 = bình thường, 1 = cooldown UI)
    skillCooldownFlag: 0x548B54D, // u8 — cờ đang chạy cooldown (1 = đang chạy)
    canSkillA:      0x3B34BFC,   // u8 — reset về 1 lúc hồi sinh / load trận
    canSkillB:      0x3B34BFD,   // u8 — cờ local player hợp lệ
    canSkill:       0x3B34BFE,   // u8 — cờ "được phép dùng skill"
    mapType:        0x54821C8,   // u8
    mode:           0x54821D0,   // u8
    milkMaps:       [3, 21, 24, 27],  
  },

  /* ----------------------------------------------------------------------
   * MilkChoco module — cocos2d vtable addresses (phân loại pointer)
   * -------------------------------------------------------------------- */
  vtable: {
    GameScene:     0x35A0A98,
    FrameworkScene:0x35DA418,
    Node:          0x366BE90,
    Camera:        0x3675CA0,
    Director:      0x366A9A0,
    Scene:         0x3671B90,
    Sprite:        0x3676D60,
    Sprite3D:      0x3667C18,
    EntityObject:  0x35AE680,
    ResolutionEvent: 0x367D6B0,  // off_10367D6B0 — cocos Console::commandResolution event
  },

  /* ----------------------------------------------------------------------
   * MilkChoco module — hàm game (base + offset)
   *  *_ZN... = tên mangled trong bảng offset gốc
   * -------------------------------------------------------------------- */
  func: {
    
    getUserByUserSeq:   0x00044F0,  // _ZN15UserInfoManager16GetUserByUserSeqEj
    getUserByOrder:     0x000451C,  // _ZN15UserInfoManager14GetUserByOrderEh
    onUserAdd:          0x6AC498,   // hook: args[1] = UserInfor*
    isSameTeamPred:     0x999660,   
    isSameTeam:         0x191B520,  // IDA sub_10191B520 — so sánh team tập trung
    getGameScene:       0x414D3C,   // _ZN5Cloud7MapData12GetGameSceneEv
    getMapType:         0x414B1C,   // _ZN5Cloud7MapData10GetMapTypeEv
    getMode:            0x414B4C,   // _ZN5Cloud7MapData7GetModeEv
    isTeamModeFlag:     0x8E82C8,   // sub_1008E82C8 — chọn team byte +3930
    getLeaveFlag:       0x1400208,  // _ZN5Cloud12GetLeaveFlagEv
    setGameTime:        0x8E8220,   // sub_1008E8220 — _ZN5Cloud8GameData11SetGameTimeEf
    getJoinCharId:      0x1BCD4D0,  // sub_101BCD4D0 -> byte_103B3C198 (JoinMatch a1)
    setJoinSlot:        0x414B88,   // sub_100414B88 — JoinMatch a2 source setter
    getJoinSlot:        0x414B7C,   // sub_100414B7C — JoinMatch a2 source
    getLobbyChar:       0x414D24,   // sub_100414D24 -> qword_105484B18
    getCharNum:         0x8E8650,   // sub_1008E8650 -> charNum used by normal lobby join

    
    setCameraAngleX:    0x7B0D8C,   // _ZN5Cloud10CameraData15SetCameraAngleXEf
    getCameraAngleX:    0x7B0D80,   // _ZN5Cloud10CameraData15GetCameraAngleXEv
    getCameraAngleY:    0x7B0D98,   // _ZN5Cloud10CameraData15GetCameraAngleYEv
    setCameraAngleY:    0x7B0DA4,   // _ZN5Cloud10CameraData15SetCameraAngleYEf
    getCameraUserInfo:  0x7B0DEC,   // _ZN5Cloud10CameraData24GetCameraUserInformationEv
    aimHeight:          0x7B0D1C,   // sub_1007B0D1C -> 9.0, muzzle height used by attack vector

    
    setDesignResolution: 0x2E13778, // sub_102E13778 -> GLViewImpl vtable +0xB8 (policy, w, h)
    layoutSubviews:     0x2DF93A8,  

    
    moveAI:             0x3A7FA4,   // _ZN14UserMoveSystem6MoveAIERNS_13CollisionDataERN7cocos2d4Vec3ES4_fR9GameSceneR9UserInforf
    getMoveSpeedCalc:   0x3A54F4,   
    jump:               0xA4C87C,   // _ZN16SystemPacketSend4JumpE...

    
    canAtk:             0x695BBC,   // _ZN9GameScene6CanAtkEP9UserInforS1_19eUnableToAttackFlag
    canAtkWithoutVisible:0x697A88,  // _ZN9GameScene20CanAtkWithoutVisibleEP9UserInforS1_
    isRayBlockedByEntity:0xFF3F60,  // _ZN16CEntityObjectMgr20IsRayBlockedByEntityEjRKN7cocos2d3RayEf
    callThrow:          0x66B530,   // entry thật; dump ghi 0x66B564 (nằm trong thân hàm)
    callThrowDump:      0x66B564,   
    throw:              0x681668,   // _ZN9GameScene5ThrowEP9UserInfor
    gameEnd:            0x68FFC8,   // _ZN9GameScene7GameEndEv
    exitGame:           0x684A10,   // sub_100684A10 — GameScene::ExitGame, sends LeaveMatch then town transition
    getRespawnTick:     0x68FF6C,   // _ZNK9GameScene14GetRespawnTickEv
    shakeCamera:        0x117E2BC,  // _ZN6Recoil11ShakeCameraERKf
    getAimGap:          0x117E440,  // _ZN6Spread19GetAimGapByCurStateEv — getter zero-arg thật
    getAimGapState:     0x116FA4C,  

    
    getReloadSpeedRate:     0xED2F20,
    getAimSpreadMoving:     0xED2F38,
    getAimSpreadShooting:   0xED2F50,
    getHeadShotDamageRate:  0xED3264,
    getBodyShotDamageRate:  0xED327C,

    
    getSkillTime:       0x127EC2C,  
    getSkillTimeReal:   0x128D638,  // getter thật: float Cloud::CharData::GetSkillTime()
    getSkillDamage:     0x157442C,  // _ZNK13CCharacterRef14GetSkillDamageEh
    isSkillManyTimes:   0x1C3E248,  // _ZN5Skill16IsSkillManyTimesEh
    getMaxSkillCount:   0x1C3E254,  // _ZN5Skill16GetMaxSkillCountEh
    getCurSkillCount:   0x1C3E264,  // _ZN5Skill16GetCurSkillCountEv
    decSkillCount:      0x1C3E298,  // sub_101C3E298 — trừ 1 charge khi dùng skill
    incSkillCount:      0x1C3E270,  // sub_101C3E270 — cộng 1 charge khi hồi
    clearSkillCharge:   0x1C3E23C,  // sub_101C3E23C — reset charge về 0
    setCanSkill:        0x128D5FC,  // sub_10128D5FC — cờ cho phép dùng skill (0x3B34BFE)
    setCanSkillAlt:     0x128D554,  // sub_10128D554 — cờ trạng thái skill (0x3B34BFC)
    setAliveSkillFlag:  0x128D560,  // sub_10128D560 — cờ local player hợp lệ (0x3B34BFD)
    setSkillTime:       0x128D644,  // sub_10128D644 — ghi skillTime
    setSkillDuration:   0x128D674,  // sub_10128D674 — ghi độ dài cooldown
    setSkillReadyFlag:  0x128D53C,  // sub_10128D53C — ghi cờ ready (0x548B54C)
    setSkillCooldownFlag:0x128D548, // sub_10128D548 — ghi cờ cooldown (0x548B54D)
    useSkill:           0x66D138,   // sub_10066D138 — đường dùng skill, reset state ở cuối

    
    milkCan:            0x00A4E940,  // _ZN16SystemPacketSend32IsHasMilkCanOnCaptureTheMilkModeERK9UserInforh
    milkBottle:         0x00A4E9BC,  // _ZN16SystemPacketSend28IsTouchedBottleOnAssaultModeERK9UserInforh

    
    adsReward:          0xA49B74,
    joinMatch:          0xA49C20,
    leaveMatch:         0xA49CA4,
    inviteUser:         0xA49CD8,
    addPacketData:      0xA49E1C,
    friendFollowTown:   0xA49EC0,
    friendInviteMyTeam: 0xA49F68,
    fMatchStart:        0xA4A260,
    fMatchKickUserSlot: 0xA4A398,
    changeNickname:     0xA4A3D8,
    addPacketString:    0xA49714,   // sub_100A49714 -> sub_1000FFF90(a1+16, str, len)
    renameStringRet:    0xA4A414,   
    renameUiOpen:       0xDF889C,   // sub_100DF889C(a1); +0x734 free flag, +0x738 packet mode
    currencyInfo:       0xD5B3FC,   // sub_100D5B3FC -> int*; [0x4830/4] is diamonds
    sendPacket:         0xF0F3F0,   // sub_100F0F3F0 — final packet flush
    clanCreate:         0xA4AB2C,
    respawn:            0xA4BA8C,
    buffSkillMagoTotem: 0xA4C1D8,
    deBuffSkillMagoTotem:0xA4C280,
    movePacket:         0xA4C948,   // _ZN16SystemPacketSend4MoveERK9UserInfor
    moveDuringJump:     0xA4CCC0,
    healSnail:          0xA4CEF8,
    hitSnail:           0xA4CFDC,
    hitAiKillDevil:     0xA4E1D0,
    buffHitElectric:    0xA4E2EC,
    buffOnKhaos:        0xA4E43C,
    buffOnOctobber:     0xA4E4C0,
    fallTown:           0xA4E59C,
    isHasMilkCan:       0xA4E940,
    isTouchedBottle:    0xA4E9BC,
    aiDamageExplosion:  0xA4EBBC,
    entityCreateMagoTotem:0xA4F1F0,
    enterCustomTown:    0xA502B4,
    sendPurchasePassTier:0xA50804,
    sendKnockBack:      0xA50DF4,
    callThrow:          0x66B530,   
    respawnPacket:      0xA4BA8C,   
    classPackageReward: 0xA512C8,
    bonusCostume:       0xA51350,
    damageCalc:         0x67FEA8,   
    sendDamage:         0xA4D0DC,   // sub_100A4D0DC — gửi packet trừ máu lên server
    tickActions:        0xA6FD70,   // sub_100A6FD70 — cocos action tick, faults on stale node at +8
    tickFault:          0xA6FDBC,   
    tickFaultSkip:      0xA6FDF4,   
    nullSpriteBranch:   0xA809C8,   // sub_100A80910 — CBZ X0, null-sprite path used in lobby
    antiKickBranch:     0x5F83F4,   
    spriteCleanupBranch: 0xC83B30,  // sub_100C83AFC — CBZ X21 before corrupt sprite vtable deref
    spriteCleanupSkip:  0xC83B98,   // cleanup tail after sprite vtable calls

    
    canBuyClanItem:     0x146F580,
    checkAlreadyUnlockedItem:0x15B49F8,
    isItemUnlocked:     0x15B4C78,   
    setOpacity:         0xC0328,    // _ZN19Sprite3DMergeExtend10setOpacityEh
  },

  
  camera: {
    viewProj: 0x388,   // 4x4 view-projection, column-major (16 float)
    eyeX:     0x60,
    eyeY:     0x64,
    eyeZ:     0x68,
  },

  
  user: {
    worldX: 0x19C,
    worldY: 0x1A0,
    worldZ: 0x1A4,
    hp:     0x02C,       
    order:  0x0C8,       // u8 — UserInfoManager::GetUserByOrder compares +200
    status: 0x134,       // u32 — bitmask trạng thái; 0x4008 chặn skill sau khi dùng
    team:   0x0F58,      // u8
    name:   0x0FC5,      
    name2:  0x0090,      
    sprite: 0x01D0,      
    spriteScaleX: 0x40,  // float — player size
    spriteScaleY: 0x44,
    spriteScaleZ: 0x48,
  },

  
  xigncode: {
    checks: {
      
      CheckPtraced: 0x4984,
      CheckExceptionPort: 0x50a8,
      CheckThreadCreationCount: 0x59b4,
      CheckIsatty: 0x6450,
      CheckIoctl: 0x6ab4,
      
      CheckJailbreak: 0x5f594,
      CheckFlyJB: 0x7cc10,
      CheckABypass: 0x7d930,
      CheckFork: 0x7e9f8,
      CheckPopen: 0x7efdc,
      
      CheckBadExternalModuleName: 0x830ec,
      CheckBadExternalModuleRegion: 0x83b70,
      
      CheckEmulator: 0x5d268,
      CheckAppOnMac: 0x5e8f8,
      
      CheckSystemProxy: 0xba5d8,
      Objc_IsVpn: 0xb2c98,
      
      CheckRePackage: 0xb4228,
      CheckRepack: 0xb5298,
    },
    reporter: {
      Reporter_Write4: 0xb8f08,   
      Reporter_Write5: 0xb9144,   
      Reporter_Write3: 0xb95b4,   
      Reporter_Write4b: 0xb95ec,  
      OnHackDetected: 0xc4ecc,
    },
    terminate: 0xb9864,           // sub_B9864 — log "raphael:: term!" + exit(0)
    sysctlPFlag: 0x20,            // struct extern_proc.p_flag (P_TRACED = 0x800)
  },

  
  jbPaths: [
    '/Applications/Cydia.app', '/Applications/Sileo.app', '/Applications/Filza.app',
    '/Applications/TrollStore.app', '/Applications/TrollStoreLite.app',
    '/Applications/Shadow.app', '/Applications/A-Bypass.app', '/Applications/FlyJB.app',
    '/Applications/Dopamine.app', '/Applications/RootHide.app', '/Applications/Ui',
    '/usr/sbin/sshd', '/usr/bin/sshd', '/usr/sbin/frida-server', '/usr/lib/frida',
    '/usr/lib/frida-agent.dylib', '/var/jb', '/var/lib/dpkg', '/etc/apt',
    '/private/var/lib/apt', '/Library/MobileSubstrate', '/Library/PreferenceLoader',
    '/usr/lib/libsubstrate.dylib', '/usr/lib/libhooker.dylib', '/usr/lib/TweakInject',
    '/usr/lib/libellekit.dylib', '/bin/sh', '/bin/bash', '/etc/ssh', '/private/var/stash',
    '/private/var/mobile/Library/Filza', '/var/mobile/Library/Filza',
  ],
};
