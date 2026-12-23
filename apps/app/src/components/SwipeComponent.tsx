import { Feather } from '@expo/vector-icons';
import React, { FC, ReactElement, useCallback, useRef } from 'react';
import { StyleSheet, TouchableOpacity, View, ViewStyle } from 'react-native';
import { RectButton } from 'react-native-gesture-handler';
import Swipeable, {
  SwipeableMethods,
  SwipeDirection,
} from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated, {
  interpolate,
  SharedValue,
  useAnimatedStyle,
} from 'react-native-reanimated';
import { blue, red } from '../theme';

type ActionProps = {
  color: string;
  x: number;
  progress: SharedValue<number>;
  onPress: () => void;
  children: ReactElement;
};

const SwipeAction: FC<ActionProps> = ({ color, x, progress, onPress, children }) => {
  const animatedStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateX: interpolate(progress.value, [0, 1], [x, 0]) }],
  }));

  return (
    <Animated.View style={[styles.actionWrapper, animatedStyle]}>
      <RectButton
        style={[styles.action, { backgroundColor: color }]}
        onPress={onPress}
      >
        {children}
      </RectButton>
    </Animated.View>
  );
};

type Props = {
  style?: ViewStyle;
  showFlip?: boolean;
  onPress?: () => void;
  onLongPress?: () => void;
  onLeftAction?: () => void;
  onRightAction?: () => void;
  children: React.ReactNode;
};

export const SwipeComponent: FC<Props> = ({
  style,
  showFlip,
  children,
  onPress,
  onLongPress,
  onLeftAction,
  onRightAction,
}) => {
  const swiper = useRef<SwipeableMethods>(null);

  const [isSwiping, setIsSwiping] = React.useState(false);

  const renderLeftActions = useCallback(
    (progress: SharedValue<number>) => {
      if (!onLeftAction) {
        return null;
      }
      return (
        <View style={styles.buttonWrapper}>
          <SwipeAction color={blue} x={-64} progress={progress} onPress={onLeftAction}>
            {showFlip ? (
              <Feather name="rotate-cw" color={'white'} size={24} />
            ) : (
              <Feather name="copy" color={'white'} size={24} />
            )}
          </SwipeAction>
        </View>
      );
    },
    [onLeftAction, showFlip]
  );

  const onLeftOpen = useCallback(() => {
    if (!onLeftAction) {
      return;
    }
    setTimeout(onLeftAction, 100);
    // setTimeout(onLeftAction, 100);
    swiper.current?.close();
  }, [onLeftAction]);

  const renderRightActions = useCallback(
    (progress: SharedValue<number>) => {
      if (!onRightAction) {
        return null;
      }
      return (
        <View style={styles.buttonWrapper}>
          <SwipeAction color={red} x={64} progress={progress} onPress={onRightAction}>
            <Feather name="trash" color={'white'} size={24} />
          </SwipeAction>
        </View>
      );
    },
    [onRightAction]
  );

  const onRightOpen = useCallback(() => {
    if (!onRightAction) {
      return;
    }
    setTimeout(onRightAction, 100);
    // onRightAction?.();
    swiper.current?.close();
  }, [onRightAction]);

  return (
    <Swipeable
      ref={swiper}
      friction={4}
      leftThreshold={35}
      containerStyle={style || styles.container}
      renderLeftActions={renderLeftActions}
      renderRightActions={renderRightActions}
      onSwipeableWillOpen={() => setIsSwiping(true)}
      onSwipeableWillClose={() => setIsSwiping(false)}
      onSwipeableOpen={(direction) => {
        direction === SwipeDirection.LEFT ? onLeftOpen() : onRightOpen();
      }}
      onSwipeableOpenStartDrag={() => {
        setIsSwiping(true);
      }}
    >
      <TouchableOpacity
        style={{ flex: 1 }}
        activeOpacity={0.7}
        onPress={() => {
          if (!isSwiping) onPress?.()
        }}
        onLongPress={onLongPress}
      >
        {children}
      </TouchableOpacity>
    </Swipeable>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  actionWrapper: { flex: 1 },
  action: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    borderRadius: 10,
    marginHorizontal: 8,
  },
  buttonWrapper: {
    width: 75,
    flexDirection: 'row',
    marginVertical: 10,
  },
});
